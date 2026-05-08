export class CalendarManager {
    constructor(app) {
        this.app = app;
    }

    async changeMonth(direction) {
        const app = this.app;
        if (!app.canNavigateToFuture(direction)) return;
        app.currentDate.setMonth(app.currentDate.getMonth() + direction);
        const lastEntryDate = await app.loadEntriesForMonth(app.currentDate.getFullYear(), app.currentDate.getMonth());
        if (lastEntryDate) {
            app.selectedDate = lastEntryDate;
            app.renderEntries(app.selectedDate);
        }
        app.renderCalendar();
    }

    async goToToday() {
        const app = this.app;
        app.currentDate = new Date();
        app.selectedDate = app.formatDateKey(new Date());
        await app.loadEntriesForMonth(app.currentDate.getFullYear(), app.currentDate.getMonth());
        app.renderCalendar();
        app.showEntries(app.selectedDate);
    }

    populateDateSelects() {
        const app = this.app;
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();

        for (let year = 1993; year <= currentYear; year++) {
            const option = document.createElement('option');
            option.value = year;
            option.textContent = year;
            app.yearSelect.appendChild(option);
        }
        app.yearSelect.value = currentYear;

        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = app.t('selectMonth');
        placeholder.disabled = true;
        placeholder.selected = true;
        app.monthSelect.appendChild(placeholder);

        for (let month = 0; month < 12; month++) {
            const option = document.createElement('option');
            option.value = month;
            option.textContent = app.t('months')[month];
            app.monthSelect.appendChild(option);
        }
        app.monthSelect.value = currentMonth;
    }

    updateDateSelects() {
        const app = this.app;
        if (app.selectedDate) {
            const [year, month] = app.selectedDate.split('-').map(Number);
            app.yearSelect.value = year;
            app.monthSelect.value = month - 1;
        }
    }

    resetMonthSelect() {
        this.app.monthSelect.value = '';
    }

    async jumpToDate() {
        const app = this.app;
        if (app.monthSelect.value === '') return;
        const year = parseInt(app.yearSelect.value);
        const month = parseInt(app.monthSelect.value);
        app.currentDate = new Date(year, month, 1);
        await app.loadEntriesForMonth(year, month);
        app.renderCalendar();

        let firstEntryDate = null;
        const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
        const sortedDates = Object.keys(app.entries)
            .filter(date => date.startsWith(monthKey))
            .sort();

        if (sortedDates.length > 0) {
            firstEntryDate = sortedDates[0];
        } else {
            firstEntryDate = app.formatDateKey(new Date(year, month, 1));
        }

        app.selectedDate = firstEntryDate;
        app.showEntries(app.selectedDate);
    }

    renderCalendar() {
        const app = this.app;
        const year = app.currentDate.getFullYear();
        const month = app.currentDate.getMonth();

        app.currentMonthEl.textContent = `${app.t('months')[month]} ${year}`;
        app.nextMonthBtn.disabled = !app.canNavigateToFuture(1);

        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const daysInPrevMonth = new Date(year, month, 0).getDate();

        const frag = document.createDocumentFragment();
        const temp = document.createElement('div');
        const today = new Date();
        const todayStr = app.formatDateKey(today);

        for (let i = firstDay - 1; i >= 0; i--) {
            temp.innerHTML = `<div class="day other-month">${daysInPrevMonth - i}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        for (let day = 1; day <= daysInMonth; day++) {
            const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isToday = dateKey === todayStr;
            const isSelected = dateKey === app.selectedDate;
            const hasEntries = app.entries[dateKey] && app.entries[dateKey].length > 0;
            const isFuture = dateKey > todayStr;

            let classes = 'day';
            if (isFuture) {
                classes += ' future';
            } else {
                if (isToday) classes += ' today';
                if (isSelected) classes += ' selected';
                if (hasEntries) classes += ' has-entries';
            }

            temp.innerHTML = `<div class="${classes}" data-date="${dateKey}">${day}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        const remainingCells = 42 - (firstDay + daysInMonth);
        for (let day = 1; day <= remainingCells; day++) {
            temp.innerHTML = `<div class="day other-month">${day}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        app.calendarDays.innerHTML = '';
        app.calendarDays.appendChild(frag);

        if (!app._calendarClickHandler) {
            app._calendarClickHandler = async (e) => {
                const day = e.target.closest('.day:not(.other-month):not(.future)');
                if (!day) return;

                const date = day.dataset.date;
                app.selectedDate = date;
                app.renderCalendar();

                await app.showEntries(date); // wait until list content is updated (if async)

                requestAnimationFrame(() => {
                    const entriesHeader = document.getElementById('entriesHeader');
                    if (entriesHeader) {
                        entriesHeader.scrollIntoView({ top: 0, behavior: 'auto' });
                    }
                });
            };

            app.calendarDays.addEventListener('click', app._calendarClickHandler);
        }
    }

    formatDateKey(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    formatDate(dateKey) {
        const app = this.app;
        const [year, month, day] = dateKey.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        const weekday = app.t('weekdaysFull')[date.getDay()];
        const monthName = app.t('months')[month - 1];
        return `${weekday}, ${monthName} ${day}, ${year}`;
    }

    canNavigateToFuture(direction) {
        if (direction <= 0) return true;
        const app = this.app;
        const today = new Date();
        const nextMonth = new Date(app.currentDate);
        nextMonth.setMonth(nextMonth.getMonth() + direction);
        return nextMonth <= today;
    }

    initCalendarToggle() {
        const openCalendarBtn = document.getElementById('openCalendarBtn');
        const closeCalendarBtn = document.getElementById('closeCalendarBtn');
        const calendar = document.getElementById('calendar');
        const entryFeed = document.getElementById('entryFeed');
        
        openCalendarBtn.addEventListener('click', () => {
            if (!calendar || entryFeed && !entryFeed.classList.contains('hidden')) return;

            calendar.style.maxHeight = '0';
            calendar.classList.remove('hidden');
            requestAnimationFrame(() => {
                calendar.style.maxHeight = calendar.scrollHeight + 'px';
            });
            openCalendarBtn.classList.add('hidden');
            closeCalendarBtn.classList.remove('hidden');

            const dateToShow = this.app.selectedDate || this.app.formatDateKey(new Date());
            this.app.showEntries(dateToShow);
            this.app.entriesSection?.classList.remove('hidden');
            const entriesSection = document.getElementById('entriesSection');
            entriesSection.scrollTop = 0;
        });
        
        closeCalendarBtn.addEventListener('click', () => {
            if (!calendar) return;

            calendar.style.maxHeight = calendar.scrollHeight + 'px';
            requestAnimationFrame(() => {
                calendar.style.maxHeight = '0';
            });
            setTimeout(() => {
                calendar.classList.add('hidden');
            }, 300);
            openCalendarBtn.classList.remove('hidden');
            closeCalendarBtn.classList.add('hidden');
        });   
    }


    initSwipeAndWheelNavigation() {
        const app = this.app;
        let startX = 0;
        let startY = 0;
        app.calendarDays.addEventListener('touchstart', (e) => {
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            app.calendarDays.style.transition = 'none';
        }, { passive: true });

        app.calendarDays.addEventListener('touchmove', (e) => {
            if (!startX) return;
            const currentX = e.touches[0].clientX;
            const diffX = currentX - startX;
            if (Math.abs(diffX) > 10) {
                const translateX = Math.max(-100, Math.min(100, diffX * 0.3));
                app.calendarDays.style.transform = `translateX(${translateX}px)`;
            }
        }, { passive: true });

        app.calendarDays.addEventListener('touchend', (e) => {
            if (!startX || !startY) return;
            const endX = e.changedTouches[0].clientX;
            const endY = e.changedTouches[0].clientY;
            const diffX = startX - endX;
            const diffY = startY - endY;
            app.calendarDays.style.transition = '';
            app.calendarDays.style.transform = '';
            if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 50) {
                const direction = diffX > 0 ? 1 : -1;
                if (!app.canNavigateToFuture(direction)) return;
                this.animatePageTurn(direction);
            }
            startX = 0;
            startY = 0;
        }, { passive: true });
    }

    animatePageTurn(direction) {
        const app = this.app;
        const outClass = direction > 0 ? 'swipe-out-left' : 'swipe-out-right';
        const inClass = direction > 0 ? 'swipe-in-right' : 'swipe-in-left';
        app.calendarDays.classList.add(outClass);
        setTimeout(() => {
            app.currentDate.setMonth(app.currentDate.getMonth() + direction);
            app.renderCalendar();
            app.calendarDays.classList.remove(outClass);
            app.calendarDays.classList.add(inClass);
            requestAnimationFrame(() => {
                app.calendarDays.classList.remove(inClass);
            });
            app.loadEntriesForMonth(app.currentDate.getFullYear(), app.currentDate.getMonth()).then(() => {
                app.renderCalendar();
            });
        }, 150);
    }
}
