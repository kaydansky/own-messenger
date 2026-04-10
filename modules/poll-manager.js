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
            try {
                const { data, error } = await app.supabase.auth.signInAnonymously();
                if (error) throw error;
                app.user = data.user;
                app.updateAuthUI();
            } catch (err) {
                console.error('Anonymous auth failed:', err);
                alert(app.t('alertSignInToVote'));
                return;
            }
        }

        try {
            const { data: existingVote } = await app.supabase
                .from('poll_votes')
                .select('id')
                .eq('poll_id', pollId)
                .eq('user_id', app.user.id)
                .maybeSingle();

            if (existingVote) {
                alert(app.t('alertAlreadyVoted'));
                app.renderEntries(app.selectedDate);
                return;
            }

            if (!confirm(app.t('confirmVote'))) {
                app.renderEntries(app.selectedDate);
                return;
            }

            const { error } = await app.supabase
                .from('poll_votes')
                .insert({
                    poll_id: pollId,
                    option_id: optionId,
                    user_id: app.user.id
                });
            if (error) throw error;

            const entries = app.entries[app.selectedDate] || [];
            const poll = entries.find(entry => entry.type === 'poll' && entry.id === pollId);
            if (poll) {
                poll.userVote = { poll_id: pollId, option_id: optionId };
                const option = poll.options.find(opt => opt.id === optionId);
                if (option) option.votes = (option.votes || 0) + 1;
            }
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
        app.entryForm.classList.add('hidden');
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

        if (!question) {
            alert(app.t('alertNoQuestion'));
            return;
        }
        if (question.length > 300) {
            alert(app.t('alertTooLongQuestion'));
            return;
        }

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

        app.savePollBtn.disabled = true;
        app.savePollBtn.classList.add('spinning');
        const username = app.user.user_metadata?.username || null;

        try {
            const { data: pollData, error: pollError } = await app.supabase
                .from('polls')
                .insert({
                    question,
                    user_id: app.user.id,
                    date: app.selectedDate,
                    username
                })
                .select()
                .single();
            if (pollError) throw pollError;

            const optionsData = options.map((option, index) => ({
                poll_id: pollData.id,
                option_text: option,
                position: index + 1
            }));

            const { data: optionsInsertData, error: optionsError } = await app.supabase
                .from('poll_options')
                .insert(optionsData)
                .select();
            if (optionsError) throw optionsError;

            const optionsSaved = optionsInsertData.map(optionData => ({
                id: optionData.id,
                text: optionData.option_text,
                position: optionData.position,
                votes: 0
            }));

            const newPoll = {
                id: pollData.id,
                user_id: app.user.id,
                question,
                options: optionsSaved,
                createdAt: new Date().toISOString(),
                username,
                type: 'poll'
            };

            if (!app.entries[app.selectedDate]) {
                app.entries[app.selectedDate] = [];
            }
            app.entries[app.selectedDate].push(newPoll);
            this.hidePollForm();
            app.showToast(app.t('pollCreated'));
            app.renderEntries(app.selectedDate);
            await app.sendPushNotification('poll', pollData.id, app.truncateMessage(question));
        } catch (error) {
            console.error('Error saving poll:', error);
            alert(app.t('alertFailedToCreatePoll'));
        } finally {
            app.savePollBtn.disabled = false;
            app.savePollBtn.classList.remove('spinning');
        }
    }
}
