export class EntryManager {
    constructor(app) {
        this.app = app;
    }

    showEntries(date) {
        const app = this.app;
        app.entriesSection.classList.remove('hidden');
        app.selectedDateTitle.textContent = app.formatDate(date);
        app.renderEntries(date);
        app.updateDateSelects();
    }

    renderEntries(date) {
        const app = this.app;
        const todayKey = app.formatDateKey(new Date());
        if (app.selectedDate !== todayKey) {
            app.hideEntryForm();
        }

        const entries = app.entries[date] || [];
        // app.toggleAddPollBtn();

        entries.sort((a, b) => {
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            return timeA - timeB;
        });

        app.updateEntryNavigation();

        if (entries.length === 0) {
            const message = app.t('noEntries');
            app.entryList.innerHTML = `<li class="no-entries">${message}</li>`;
            app.toggleReplyButton();
            return;
        }

        const frag = document.createDocumentFragment();
        for (const entry of entries) {
            const el = entry.type === 'poll'
                ? app.pollManager.createPollElement(entry, date)
                : this.createEntryElement(entry, date);
            frag.appendChild(el);
        }

        app.entryList.innerHTML = '';
        app.entryList.appendChild(frag);

        entries.forEach(entry => {
            if (entry.images && entry.images.length > 0) {
                app.imageManager.loadEntryImages(entry.id, entry.images);
            }
        });

        app.searchQuery = '';
        app.updatePollCountdowns(entries);
        app.toggleReplyButton();
    }

    isDateEarlierThanToday(dateString) {
        const today = new Date();
        const todayStr = today.getFullYear() + '-' +
            String(today.getMonth() + 1).padStart(2, '0') + '-' +
            String(today.getDate()).padStart(2, '0');
        return dateString < todayStr;
    }

    toggleReplyButton() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (!app.entryForm.classList.contains('hidden') || document.activeElement === app.entryTextarea) {
            app.replyButton.classList.add('hidden');
            app.replyBtnSeparator.classList.add('hidden');
            return;
        }
        if (app.entries && app.entries[app.selectedDate] && app.entries[app.selectedDate].length > 0) {
            app.replyButton.classList.remove('hidden');
            app.replyBtnSeparator.classList.remove('hidden');
        } else {
            app.replyButton.classList.add('hidden');
            app.replyBtnSeparator.classList.add('hidden');
        }
    }

    toggleAddPollBtn() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (this.isDateEarlierThanToday(app.selectedDate)) {
            app.addPollBtn.style.display = 'none';
        } else if (app.user) {
            app.addPollBtn.style.display = 'flex';
        }
    }

    updatePollCountdowns(entries) {
        const app = this.app;
        const pollCountdowns = new Map();
        const currentPollIds = new Set();

        entries.forEach(entry => {
            if (entry.type === 'poll' && entry.createdAt) {
                currentPollIds.add(entry.id);
            }
        });

        for (const [pollId, intervalId] of pollCountdowns.entries()) {
            if (!currentPollIds.has(pollId)) {
                clearInterval(intervalId);
                pollCountdowns.delete(pollId);
            }
        }

        entries.forEach(entry => {
            if (entry.type !== 'poll' || !entry.createdAt) return;

            const pollElement = document.querySelector(`.entry-item[data-poll-id="${entry.id}"]`);
            if (!pollElement) return;

            const countdownEl = pollElement.querySelector(`.poll-countdown[data-poll-id="${entry.id}"]`);
            if (!countdownEl) return;

            const isExpired = app.isPollExpired(entry);
            if (pollCountdowns.has(entry.id) && isExpired) {
                clearInterval(pollCountdowns.get(entry.id));
                pollCountdowns.delete(entry.id);
            }

            if (!isExpired && !pollCountdowns.has(entry.id)) {
                const intervalId = setInterval(() => {
                    const nowExpired = app.isPollExpired(entry);
                    if (nowExpired) {
                        countdownEl.textContent = app.t('pollExpired');
                        countdownEl.classList.add('poll-expired');
                        clearInterval(intervalId);
                        pollCountdowns.delete(entry.id);
                        return;
                    }
                    const pollCreationTime = new Date(entry.createdAt).getTime();
                    const expirationTime = pollCreationTime + POLL_LIFETIME_SECONDS * 1000;
                    const timeLeft = expirationTime - Date.now();
                    const timeRemaining = app.formatTimeRemaining(timeLeft);
                    countdownEl.textContent = timeRemaining;
                }, 1000);
                pollCountdowns.set(entry.id, intervalId);
            } else if (isExpired) {
                countdownEl.textContent = app.t('pollExpired');
                countdownEl.classList.add('poll-expired');
            }
        });
    }

    createEntryElement(entry, date) {
        const app = this.app;
        const li = document.createElement('li');
        li.className = 'entry-item';
        li.setAttribute('data-entry-id', entry.id);
        li.dataset.userVote = entry.userVote === true ? 'true' : entry.userVote === false ? 'false' : '';

        const contentDiv = document.createElement('div');
        contentDiv.className = 'entry-content';

        if (entry.parentEntry) {
            const quote = document.createElement('div');
            quote.className = 'reply-quote';

            const dateText = entry.parentEntry.createdAt
                ? new Date(entry.parentEntry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' })
                    + ' ' + new Date(entry.parentEntry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false })
                : '';

            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${app.escapeHtml(entry.parentEntry.username)}<br>${dateText}`;

            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            const cleanParentText = (entry.parentEntry.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = app.truncateText(cleanParentText);

            // Add images if present
            const parentImages = entry.parentEntry.images || [];
            if (parentImages.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'reply-quote-images';
                
                parentImages.forEach(imgUrl => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'reply-quote-image-wrapper';
                    const img = document.createElement('img');
                    img.src = imgUrl;
                    img.className = 'reply-quote-thumbnail';
                    img.loading = 'lazy';
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        app.showImageModal(imgUrl);
                    });
                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });
                
                text.appendChild(imagesContainer);
            }

            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                const parentDate = entry.parentEntry.createdAt
                    ? new Date(entry.parentEntry.createdAt).toISOString().split('T')[0]
                    : null;
                if (parentDate && entry.parentEntry.id) {
                    const [year, month, day] = parentDate.split('-').map(Number);
                    app.currentDate = new Date(year, month - 1, day);
                    app.selectedDate = parentDate;
                    app.loadEntriesForMonth(year, month - 1).then(() => {
                        app.renderCalendar();
                        app.showEntries(parentDate);
                        app.entriesSection.classList.remove('hidden');
                        app.scrollToEntry(entry.parentEntry.id);
                    });
                }
            });
        }

        if (entry.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';

            const dashText = document.createTextNode('— ');
            authorDiv.appendChild(dashText);

            const usernameSpan = document.createElement('span');
            usernameSpan.className = 'clickable-username';
            usernameSpan.setAttribute('title', app.t('viewUserEntries'));
            usernameSpan.textContent = entry.username;
            usernameSpan.addEventListener('click', () => {
                app.showUserEntriesModal(entry.user_id, entry.username);
            });
            authorDiv.appendChild(usernameSpan);

            authorDiv.appendChild(document.createElement('br'));

            const timeSpan = document.createElement('span');
            timeSpan.className = 'entry-time';
            if (entry.createdAt) {
                const dateText = new Date(entry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' });
                const timeText = new Date(entry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false });
                timeSpan.textContent = `${dateText} ${timeText}`;
            }
            authorDiv.appendChild(timeSpan);
            contentDiv.appendChild(authorDiv);
        }

        const textDiv = document.createElement('div');
        textDiv.className = 'entry-text';
        textDiv.style.userSelect = 'none';
        textDiv.style.webkitUserSelect = 'none';
        const cleanText = (entry.text || '').replace(/\[\d+\]/g, '');
        if (app.searchQuery) {
            textDiv.innerHTML = app.highlightText(app.truncateText(app.escapeHtml(cleanText)), app.searchQuery);
        } else {
            textDiv.innerHTML = app.truncateText(app.escapeHtml(cleanText));
        }
        contentDiv.appendChild(textDiv);

        let longPressTimer;
        textDiv.addEventListener('touchstart', (e) => {
            // Prevent default immediately to block browser's default touch behavior
            e.preventDefault();
            longPressTimer = setTimeout(() => {
                if (!app.user || app.user.is_anonymous === true) {
                    alert(app.t('signInToAddEntries'));
                    return;
                }
                app.parentEntry = {
                    id: entry.id,
                    username: entry.username || '',
                    createdAt: entry.createdAt || '',
                    text: app.truncateQuote(entry.text),
                    images: entry.images || []
                };
                app.showEntryForm();
            }, 600);
        }, { passive: false });

        textDiv.addEventListener('touchend', () => {
            clearTimeout(longPressTimer);
        }, { passive: false });
        textDiv.addEventListener('touchmove', () => {
            clearTimeout(longPressTimer);
        }, { passive: false });

        const likeDislikeDiv = document.createElement('div');
        likeDislikeDiv.className = 'entry-votes';

        const likeBtn = document.createElement('button');
        likeBtn.className = 'btn-like';
        likeBtn.dataset.entryId = entry.id;
        likeBtn.textContent = `👍 ${entry.likesCount || 0}`;
        likeDislikeDiv.appendChild(likeBtn);

        const dislikeBtn = document.createElement('button');
        dislikeBtn.className = 'btn-dislike';
        dislikeBtn.dataset.entryId = entry.id;
        dislikeBtn.textContent = `👎 ${entry.dislikesCount || 0}`;
        likeDislikeDiv.appendChild(dislikeBtn);

        contentDiv.appendChild(likeDislikeDiv);
        li.appendChild(contentDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'entry-actions';
        const menuBtn = document.createElement('button');
        menuBtn.className = 'menu-btn';
        menuBtn.setAttribute('data-entry-id', entry.id);
        menuBtn.setAttribute('data-date', date);
        menuBtn.setAttribute('data-user-id', entry.user_id);
        menuBtn.title = app.t('entryOptions');
        menuBtn.innerHTML = '<i class="bi bi-three-dots-vertical"></i>';
        actionsDiv.appendChild(menuBtn);
        li.appendChild(actionsDiv);

        return li;
    }
}
