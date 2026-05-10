export class PollManager {
    constructor(app) {
        this.app = app;
    }

    createPollElement(poll, date) {
        return this.app.createPollElement(poll, date);
    }

    async voteOnPoll(pollId, optionId) {
        const app = this.app;
        
        if (!app.user) {
            alert(app.t('alertSignInToVote'));
            if (app.isEntryFeedView) app.renderEntryFeedFromState({ preserveScroll: true });
            else app.renderEntries(app.selectedDate);
            return;
        }

        try {
            const resultCheck = await app.authManager.callDbAPI(
                'check_user_voted',
                { pollId, userId: app.user.id },
                '/api/rpc/polling'
            );

            if (resultCheck?.existingVote) {
                app.showToast(app.t('alertAlreadyVoted'));
                if (app.isEntryFeedView) app.renderEntryFeedFromState({ preserveScroll: true });
                else app.renderEntries(app.selectedDate);
                return;
            }

            if (!confirm(app.t('confirmVote'))) {
                if (app.isEntryFeedView) app.renderEntryFeedFromState({ preserveScroll: true });
                else app.renderEntries(app.selectedDate);
                return;
            }

            const resultVote = await app.authManager.callDbAPI(
                'insert_vote',
                { pollId, userId: app.user.id, optionId },
                '/api/rpc/polling'
            );
            if (resultVote?.error) throw resultVote.error;

            // Optimistic update in all local caches (day + feed)
            const applyVote = (poll) => {
                if (!poll || poll.type !== 'poll') return;
                poll.userVote = { poll_id: pollId, option_id: optionId, user_id: app.user.id };
                if (Array.isArray(poll.options)) {
                    poll.options = poll.options.map(opt => ({
                        ...opt,
                        votes: opt.id === optionId ? (opt.votes || 0) + 1 : (opt.votes || 0)
                    }));
                }
            };

            for (const dateKey of Object.keys(app.entries || {})) {
                const poll = (app.entries[dateKey] || []).find(e => e.type === 'poll' && e.id === pollId);
                if (poll) applyVote(poll);
            }

            const feedPoll = (app.entryFeedEntries || []).find(e => e.type === 'poll' && e.id === pollId);
            if (feedPoll) {
                applyVote(feedPoll);
                app.upsertFeedItem(feedPoll);
            }

            // Render current view only (no full reload)
            if (app.isEntryFeedView) {
                app.renderEntryFeedFromState({ preserveScroll: true });
            } else {
                app.renderEntries(app.selectedDate);
            }
        } catch (error) {
            console.error('Error voting on poll:', error);
            alert(app.t('alertFailedToVote'));
        }
    }

    showPollForm() {
        const app = this.app;
        app.pollForm.classList.remove('hidden');
        app.pollQuestion.focus();
    }

    hidePollForm() {
        const app = this.app;
        app.pollForm.classList.add('hidden');
        app.pollQuestion.value = '';
        const optionInputs = app.pollOptionsContainer.querySelectorAll('.poll-option-input');
        for (let i = 0; i < optionInputs.length; i++) {
            if (i < 2) {
                optionInputs[i].value = '';
            } else {
                optionInputs[i].closest('.poll-option').remove();
            }
        }
    }

    handleOptionInput(target) {
        const app = this.app;
        const optionsContainer = target.closest('.poll-options');
        const optionInputs = optionsContainer.querySelectorAll('.poll-option-input');
        const lastInput = optionInputs[optionInputs.length - 1];

        if (lastInput.value.trim() !== '' && target === lastInput) {
            const newOption = document.createElement('div');
            newOption.className = 'poll-option';
            newOption.innerHTML = '<input type="text" class="poll-option-input" placeholder="' + (optionInputs.length + 1) + '" maxlength="100">';
            optionsContainer.appendChild(newOption);
        }

        if (target.value.trim() === '' && target !== lastInput && optionInputs.length > 2) {
            const emptyInputs = Array.from(optionInputs).filter(input => input.value.trim() === '');
            if (emptyInputs.length > 1) {
                const lastEmpty = emptyInputs[emptyInputs.length - 1];
                if (lastEmpty !== optionInputs[0] && lastEmpty !== optionInputs[1]) {
                    lastEmpty.parentElement.remove();
                }
            }
        }
    }

    async savePoll() {
        const app = this.app;
        const question = app.pollQuestion.value.trim();
        const optionInputs = app.pollOptionsContainer.querySelectorAll('.poll-option-input');

        // Validate question (max 300 characters)
        if (!question) {
            alert(app.t('alertNoQuestion'));
            return;
        }
        
        if (question.length > 300) {
            alert(app.t('alertTooLongQuestion'));
            return;
        }

        // Collect and validate options (max 100 characters each, at least 2 non-empty options)
        const options = [];
        for (const input of optionInputs) {
            const value = input.value.trim();
            if (value) {
                if (value.length > 100) {
                    alert(app.t('alertTooLongOption'));
                    return;
                }
                options.push(value);
            }
        }
        
        if (options.length < 2) {
            alert(app.t('alertMinOptions'));
            return;
        }

        // Disable save button and show loading state
        app.savePollBtn.disabled = true;
        app.savePollBtn.classList.add('spinning');
        const username = app.user.user_metadata?.username || null;

        try {
            // Insert poll into polls table
            const resultSave = await app.authManager.callDbAPI('save_poll', { question, userId: app.user.id, date: app.selectedDate, username}, '/api/rpc/polling');
            
            if (resultSave?.pollError) throw resultSave.pollError;
            
            // Insert options into poll_options table
            const optionsData = options.map((option, index) => ({
                poll_id: resultSave.pollData.id,
                option_text: option,
                position: index + 1
            }));

            const resultOptions = await app.authManager.callDbAPI('save_poll_options', { options: optionsData }, '/api/rpc/polling');
            
            if (resultOptions?.optionsError) throw resultOptions.optionsError;
            
            const insertedOptions = Array.isArray(resultOptions?.optionsInsertData)
                ? resultOptions.optionsInsertData
                : [];

            // Build options from DB response; fallback to local typed options if response is empty
            const optionsSaved = (insertedOptions.length > 0
                ? insertedOptions.map(optionData => ({
                    id: optionData.id,
                    text: optionData.option_text,
                    position: optionData.position,
                    votes: 0
                }))
                : options.map((text, index) => ({
                    id: `temp-${resultSave.pollData.id}-${index}`,
                    text,
                    position: index + 1,
                    votes: 0
                }))
            ).sort((a, b) => (a.position || 0) - (b.position || 0));

            const newPoll = {
                id: resultSave.pollData.id,
                user_id: app.user.id,
                question: question,
                options: optionsSaved,
                createdAt: new Date().toISOString(),
                username: username,
                type: 'poll',
                date: resultSave.pollData?.date || app.selectedDate,
                images: Array.isArray(resultSave.pollData?.images) ? resultSave.pollData.images : [],
                image: Array.isArray(resultSave.pollData?.images) ? (resultSave.pollData.images[0] || null) : null
            };

            app._upsertEntryInDateCache(newPoll, newPoll.date);

            // Initialize the date array if it doesn't exist
            if (!app.entries[app.selectedDate]) {
                app.entries[app.selectedDate] = [];
            }

            // Add the new poll to the entries
            app.entries[app.selectedDate].push(newPoll);
            
            // Reset form and hide it
            this.hidePollForm();
            app.showToast(app.t('pollCreated'));

            // Update active view immediately from local state (no full feed reset)
            if (app.isEntryFeedView) {
                app.upsertFeedItem(newPoll);
                app.renderEntryFeedFromState({ preserveScroll: true });

                // Optional: keep latest item visible in chat-like feed
                requestAnimationFrame(() => {
                    if (app.entryFeedMessages) {
                        app.entryFeedMessages.scrollTop = app.entryFeedMessages.scrollHeight;
                    }
                });
            } else {
                if (app.selectedDate === newPoll.date) {
                    app.renderEntries(app.selectedDate);
                }
                app.renderCalendar();
            }

            const hasCompleteLocalOptions = Array.isArray(newPoll.options) && newPoll.options.length >= 2;

            // Hydrate only when local poll payload looks incomplete
            if (!hasCompleteLocalOptions) {
                app.hydratePollForRealtime?.(newPoll.id, newPoll.date)
                    .then((hydrated) => {
                        if (!hydrated) return;
                        app._upsertEntryInDateCache(hydrated, newPoll.date);
                        if (app.isEntryFeedView) {
                            app.upsertFeedItem(hydrated);
                            app.renderEntryFeedFromState({ preserveScroll: true });
                        } else if (app.selectedDate === newPoll.date) {
                            app.renderEntries(app.selectedDate);
                        }
                        app.renderCalendar();
                    })
                    .catch(() => {});
            }
            
            await app.sendPushNotification('poll', resultSave.pollData.id, app.truncateMessage(question));
        } catch (error) {
            console.error('Error saving poll:', error);
            alert(app.t('alertFailedToCreatePoll'));
        } finally {
            // Re-enable save button and remove loading state
            app.savePollBtn.disabled = false;
            app.savePollBtn.classList.remove('spinning');
        }
    }
}
