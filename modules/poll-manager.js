export class PollManager {
    constructor(app) {
        this.app = app;
    }

    createPollElement(poll, date) {
        const app = this.app;
        const li = document.createElement('li');
        li.className = 'entry-item poll-item';
        li.setAttribute('data-poll-id', poll.id);

        const contentDiv = document.createElement('div');
        contentDiv.className = 'entry-content';

        if (poll.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';

            const dashText = document.createTextNode('— ');
            authorDiv.appendChild(dashText);

            const usernameSpan = document.createElement('span');
            usernameSpan.className = 'clickable-username';
            usernameSpan.setAttribute('title', app.t('viewUserEntries'));
            usernameSpan.textContent = poll.username;
            usernameSpan.addEventListener('click', () => {
                app.showUserEntriesModal(poll.user_id, poll.username);
            });

            const pollTime = poll.createdAt ? new Date(poll.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
            const timeSpan = document.createElement('span');
            timeSpan.innerHTML = ` &bull; ${pollTime} <br> `;
            authorDiv.appendChild(usernameSpan);
            authorDiv.appendChild(timeSpan);

            const countdownSpan = document.createElement('span');
            countdownSpan.className = 'poll-countdown';
            countdownSpan.setAttribute('data-poll-id', poll.id);

            const isExpired = app.isPollExpired(poll);
            if (!isExpired && poll.createdAt) {
                const pollCreationTime = new Date(poll.createdAt).getTime();
                const expirationTime = pollCreationTime + (POLL_LIFETIME_SECONDS * 1000);
                const timeLeft = expirationTime - Date.now();
                countdownSpan.textContent = app.formatTimeRemaining(timeLeft);
            } else {
                countdownSpan.innerHTML = `<span class="poll-expired">${app.t('pollExpired')}</span>`;
            }

            authorDiv.appendChild(countdownSpan);
            contentDiv.appendChild(authorDiv);
        }

        const questionDiv = document.createElement('div');
        questionDiv.className = 'poll-question';
        questionDiv.innerHTML = app.truncateText(poll.question);
        contentDiv.appendChild(questionDiv);

        const imagesDiv = document.createElement('div');
        imagesDiv.className = 'entry-images';
        imagesDiv.id = `images-${poll.id}`;
        contentDiv.appendChild(imagesDiv);

        const optionsDiv = document.createElement('div');
        optionsDiv.className = 'poll-options';

        const isExpired = app.isPollExpired(poll);
        poll.options.forEach(option => {
            const optionDiv = document.createElement('div');
            optionDiv.className = 'poll-option';

            const labelEl = document.createElement('label');
            labelEl.className = 'poll-option-label';

            const input = document.createElement('input');
            input.type = 'radio';
            input.name = `poll-${poll.id}`;
            input.value = option.id;

            if (app.user && app.user.id === poll.user_id && poll.userVote && poll.userVote.option_id === option.id && poll.userVote.user_id === app.user.id) {
                input.checked = true;
            }
            if (isExpired) {
                input.disabled = true;
            }

            const optionText = document.createElement('span');
            optionText.className = 'poll-option-text';
            optionText.textContent = option.text;

            const voteCount = document.createElement('span');
            voteCount.className = 'poll-vote-count';
            voteCount.textContent = option.votes || 0;

            labelEl.appendChild(input);
            labelEl.appendChild(optionText);
            labelEl.appendChild(voteCount);
            optionDiv.appendChild(labelEl);
            optionsDiv.appendChild(optionDiv);
        });

        contentDiv.appendChild(optionsDiv);
        li.appendChild(contentDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'entry-actions';
        const menuBtn = document.createElement('button');
        menuBtn.className = 'menu-btn';
        menuBtn.setAttribute('data-entry-id', poll.id);
        menuBtn.setAttribute('data-date', date);
        menuBtn.setAttribute('data-user-id', poll.user_id);
        menuBtn.title = app.t('entryOptions');
        menuBtn.innerHTML = '<i class="bi bi-three-dots-vertical"></i>';
        actionsDiv.appendChild(menuBtn);
        li.appendChild(actionsDiv);

        li.style.cursor = 'pointer';
        li.addEventListener('click', (e) => {
            if (e.target.closest('input[type="radio"]') || e.target.closest('.menu-btn')) return;
            const pollDate = date;
            if (pollDate) {
                const [year, month, day] = pollDate.split('-').map(Number);
                app.currentDate = new Date(year, month - 1, day);
                app.selectedDate = pollDate;

                if (app.modalManager.isVisible('userEntries')) {
                    app.hideUserEntriesModal();
                }
                if (app.modalManager.isVisible('people')) {
                    app.hidePeopleModal();
                }

                app.loadEntriesForMonth(year, month - 1).then(() => {
                    app.renderCalendar();
                    app.showEntries(pollDate);
                    app.entriesSection.classList.remove('hidden');
                    app.scrollToEntry(poll.id);
                });
            }
        });

        return li;
    }

    async voteOnPoll(pollId, optionId) {
        const app = this.app;
        
        if (!app.user) {
            alert(app.t('alertSignInToVote'));
            app.renderEntries(app.selectedDate);
            return;
        }

        try {
            // Check if user has already voted
        const resultCheck = await app.authManager.callDbAPI('check_user_voted', { pollId, userId: app.user.id }, '/api/rpc/polling');

            if (resultCheck?.existingVote) {
                app.showToast(app.t('alertAlreadyVoted'));
                // Re-render to show the current state
                app.renderEntries(app.selectedDate);
                return;
            }

            if (!confirm(app.t('confirmVote'))) {
                // Re-render to reset the selected radio button
                app.renderEntries(app.selectedDate);
                return;
            }

            // Insert the vote
            const resultVote = await app.authManager.callDbAPI('insert_vote', { pollId, userId: app.user.id, optionId }, '/api/rpc/polling');

            if (resultVote?.error) throw resultVote.error;

            // Update local entries data with the user's vote
            const entries = app.entries[app.selectedDate] || [];
            const poll = entries.find(entry => entry.type === 'poll' && entry.id === pollId);
            
            if (poll) {
                // Add user vote to the poll object
                poll.userVote = {
                    poll_id: pollId,
                    option_id: optionId
                };

                // Update vote count for the selected option
                const option = poll.options.find(opt => opt.id === optionId);
                if (option) {
                    option.votes = (option.votes || 0) + 1;
                }
            }

            // Update the poll display with new vote count
            app.renderEntries(app.selectedDate);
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
            
            // Add the new poll to the entries object so it appears immediately
            const optionsSaved = resultOptions.optionsInsertData.map(optionData => ({
                    id: optionData.id, // Use actual database ID
                    text: optionData.option_text,
                    position: optionData.position,
                    votes: 0
                }));

            const newPoll = {
                id: resultSave.pollData.id,
                user_id: app.user.id,
                question: question,
                options: optionsSaved,
                createdAt: new Date().toISOString(),
                username: username,
                type: 'poll',
                date: resultSave.pollData?.date || app.selectedDate
            };

            // Initialize the date array if it doesn't exist
            if (!app.entries[app.selectedDate]) {
                app.entries[app.selectedDate] = [];
            }

            // Add the new poll to the entries
            app.entries[app.selectedDate].push(newPoll);
            
            // Reset form and hide it
            this.hidePollForm();
            app.showToast(app.t('pollCreated'));
            // Render entries immediately - the poll is already in app.entries
            app.renderEntries(app.selectedDate);
            
            // Refresh active view
            if (app.isEntryFeedView) {
                await app.showEntryFeedView({ reset: true });
            } else {
                app.renderEntries(app.selectedDate);
                app.renderCalendar();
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
