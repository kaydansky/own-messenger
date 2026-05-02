export class ImageManager {
    constructor(app) {
        this.app = app;
        this._modalZoom = null;
    }

    _initModalImageZoom() {
        if (this._modalZoom) return;

        const img = this.app.modalImage;
        if (!img) return;

        const state = {
            scale: 1,
            minScale: 1,
            maxScale: 4,
            x: 0,
            y: 0,
            pointers: new Map(),
            pinchStartDist: 0,
            pinchStartScale: 1,
            panStartX: 0,
            panStartY: 0
        };

        const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
        const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

        const clampPan = () => {
            if (state.scale <= 1) {
                state.x = 0;
                state.y = 0;
                return;
            }
            const maxX = ((img.clientWidth * state.scale) - img.clientWidth) / 2;
            const maxY = ((img.clientHeight * state.scale) - img.clientHeight) / 2;
            state.x = clamp(state.x, -maxX, maxX);
            state.y = clamp(state.y, -maxY, maxY);
        };

        const applyTransform = () => {
            clampPan();
            img.style.transform = `translate3d(${state.x}px, ${state.y}px, 0) scale(${state.scale})`;
        };

        const onPointerDown = (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            img.setPointerCapture?.(e.pointerId);
            state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (state.pointers.size === 1 && state.scale > 1) {
                state.panStartX = e.clientX - state.x;
                state.panStartY = e.clientY - state.y;
            } else if (state.pointers.size === 2) {
                const [p1, p2] = [...state.pointers.values()];
                state.pinchStartDist = distance(p1, p2);
                state.pinchStartScale = state.scale;
            }

            e.preventDefault();
        };

        const onPointerMove = (e) => {
            if (!state.pointers.has(e.pointerId)) return;
            state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (state.pointers.size === 2) {
                const [p1, p2] = [...state.pointers.values()];
                const d = distance(p1, p2);
                if (state.pinchStartDist > 0) {
                    state.scale = clamp((d / state.pinchStartDist) * state.pinchStartScale, state.minScale, state.maxScale);
                    if (state.scale === 1) {
                        state.x = 0;
                        state.y = 0;
                    }
                    applyTransform();
                }
            } else if (state.pointers.size === 1 && state.scale > 1) {
                state.x = e.clientX - state.panStartX;
                state.y = e.clientY - state.panStartY;
                applyTransform();
            }

            e.preventDefault();
        };

        const onPointerUpOrCancel = (e) => {
            state.pointers.delete(e.pointerId);
            if (state.pointers.size < 2) state.pinchStartDist = 0;
        };

        const onDoubleClick = (e) => {
            state.scale = state.scale > 1 ? 1 : 2;
            state.x = 0;
            state.y = 0;
            applyTransform();
            e.preventDefault();
        };

        img.addEventListener('pointerdown', onPointerDown, { passive: false });
        img.addEventListener('pointermove', onPointerMove, { passive: false });
        img.addEventListener('pointerup', onPointerUpOrCancel);
        img.addEventListener('pointercancel', onPointerUpOrCancel);
        img.addEventListener('dblclick', onDoubleClick);

        this._modalZoom = {
            reset() {
                state.scale = 1;
                state.x = 0;
                state.y = 0;
                state.pointers.clear();
                state.pinchStartDist = 0;
                state.pinchStartScale = 1;
                applyTransform();
            }
        };
    }

    handleImageUpload() {
        const app = this.app;
        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (isMobile) {
            this.showMobileOptions();
        } else {
            app.fileInput.click();
        }
    }

    handlePrivateMessageImageUpload(contactUserId) {
        const app = this.app;
        app.currentPrivateMessageContactId = contactUserId;
        app.imageUploadFlow = 'private-compose';

        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (isMobile) {
            this.showMobileOptions();
        } else {
            app.fileInput.click();
        }
    }

    showMobileOptions() {
        this.app.mobileImageOptions.classList.add('show');
    }

    async processImageFile(file) {
        const app = this.app;
        if (!file) return;
        if (!app.currentEntryDate) app.currentEntryDate = app.selectedDate;
        if (!app.currentEntryDate) app.currentEntryDate = app.formatDateKey(new Date());
        app.hideMobileOptions();

        const entryDate = app.currentEntryDate;
        const entry = app.currentEntryId && app.entries[entryDate]
            ? app.entries[entryDate].find(e => e.id === app.currentEntryId)
            : null;

        if (file.size > MAX_IMAGE_FILE_SIZE) {
            alert(app.t('imageTooLarge'));
            return;
        }

        try {
            const compressedBlob = await app.compressImage(file, 1920, 1920);
            const imageUrl = await app.saveImage(compressedBlob);

            if (app.currentPrivateMessageContactId) {
                await this.attachImageToPrivateMessage(imageUrl, app.currentPrivateMessageContactId);
                app.currentPrivateMessageContactId = null;
            } else if (entry && entry.type === 'poll') {
                await this.attachImageToPoll(imageUrl, entry);
            } else {
                await this.attachImageToEntry(imageUrl);
            }

            app.fileInput.value = '';
            app.cameraInput.value = '';
        } catch (error) {
            console.error('Error processing image:', error);
            alert(app.t('alertImageProcessingFailed'));
        }
    }

    async attachImageToPoll(imageUrl, poll) {
        const app = this.app;
        if (!poll.images) poll.images = [];
        poll.images.push(imageUrl);
        
        const result = await app.authManager.callDbAPI('attach_images_to_poll', { pollId: poll.id, images: poll.images }, '/api/rpc/polling');
        
        if (result?.error) {
            console.error('Error attaching images to poll:', result.error);
            alert(app.t('alertImageProcessingFailed'));
            return;
        }

        const targetDate = app.currentEntryDate || poll.date || app.selectedDate;
        app.loadEntriesForMonth(app.currentDate.getFullYear(), app.currentDate.getMonth(), true);
        app.renderEntries(targetDate);
        app.renderCalendar();
        app.currentEntryDate = null;
    }

    async attachImageToPrivateMessage(imageUrl, contactUserId) {
        const app = this.app;
        if (!app.user || !contactUserId) return;

        const payload = {
            sender_id: app.user.id,
            contact_id: contactUserId,
            message_text: '',
            images: [imageUrl],
            created_at: new Date().toISOString(),
            read: false,
            edited: false
        };

        if (app.parentEntry && app.parentEntry.id) {
            payload.parent_entry_id = app.parentEntry.id;
        }

        try {
            const result = await app.authManager.callDbAPI('save_private_message', { payload }, '/api/rpc/private');
            
            if (result?.error) {
                throw result.error;
            }
            
            const data = result.data;

            const conversationContainer = document.getElementById('conversationMessages');
            if (conversationContainer) {
                const senderUsername = app.user.user_metadata?.username || null;
                const tempEntry = {
                    id: data.id,
                    user_id: data.sender_id,
                    username: senderUsername,
                    text: data.message_text,
                    images: data.images,
                    createdAt: data.created_at,
                    type: 'entry',
                    contact_id: contactUserId,
                    parentEntry: app.parentEntry || null
                };

                if (!Array.isArray(app.conversationMessages)) {
                    app.conversationMessages = [];
                }
                app.conversationMessages.push(tempEntry);
                app.renderConversationMessages([tempEntry], conversationContainer);
                conversationContainer.scrollTop = conversationContainer.scrollHeight;
            }

            await app.sendPushNotification('private_message', data.id, app.t('entryContainsImages'), contactUserId);
            
            // Clear parent entry after sending
            app.hideConversationQuote();
        } catch (error) {
            console.error('Error attaching image to private message:', error);
            alert(app.t('alertImageProcessingFailed'));
        }
    }

    async attachImageToEntry(imageUrl) {
        const app = this.app;
        const targetDate = app.currentEntryDate || app.selectedDate;
        let entryRef;

        if (app.currentEntryId) {
            if (!app.entries[targetDate]) app.entries[targetDate] = [];
            const entry = app.entries[targetDate].find(e => e.id === app.currentEntryId);
            if (entry) {
                if (!entry.images) entry.images = [];
                entry.images.push(imageUrl);
                entryRef = entry;
            }
            app.currentEntryId = null;
        } else {
            if (!app.entries[targetDate]) app.entries[targetDate] = [];
            let existingEmptyEntry = app.entries[targetDate].find(e =>
                e.type === 'entry' && (!e.text || e.text.trim() === '') && (!e.images || e.images.length === 0)
            );
            if (existingEmptyEntry) {
                if (!existingEmptyEntry.images) existingEmptyEntry.images = [];
                existingEmptyEntry.images.push(imageUrl);
                entryRef = existingEmptyEntry;
            } else {
                const newEntry = {
                    id: Date.now().toString(),
                    user_id: app.user.id,
                    username: app.user.user_metadata?.username || null,
                    text: '',
                    images: [imageUrl],
                    type: 'entry',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
                app.entries[targetDate].push(newEntry);
                entryRef = newEntry;
            }
        }

        await app.saveEntries();
        app.renderEntries(targetDate);
        app.renderCalendar();

        if (entryRef && entryRef.id) {
            await app.sendPushNotification('image', entryRef.id, app.t('entryContainsImages'));
        }

        app.currentEntryDate = null;
    }

    createEntryForImageUpload() {
        const app = this.app;
        if (app.currentEntryId) return;
        if (!app.selectedDate) app.selectedDate = app.formatDateKey(new Date());
        app.currentEntryDate = app.selectedDate;
        if (!app.entries[app.selectedDate]) app.entries[app.selectedDate] = [];

        let existingEmptyEntry = app.entries[app.selectedDate].find(e =>
            e.type === 'entry' && (!e.text || e.text.trim() === '') && (!e.images || e.images.length === 0)
        );

        if (!existingEmptyEntry) {
            const newEntry = {
                id: Date.now().toString(),
                user_id: app.user.id,
                username: app.user.user_metadata?.username || null,
                text: '',
                images: [],
                type: 'entry',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            app.entries[app.selectedDate].push(newEntry);
            app.currentEntryId = newEntry.id;
        } else {
            app.currentEntryId = existingEmptyEntry.id;
        }
    }

    async showImageModal(imageUrl) {
        const app = this.app;
        app.modalImage.src = imageUrl;
        this._initModalImageZoom();
        this._modalZoom?.reset();
        app.addModalCloseHandlers();
        app.modalManager.show('image');
    }

    closeImageModal() {
        const app = this.app;
        this._modalZoom?.reset();
        app.modalManager.hide('image');
    }

    addModalCloseHandlers() {
        const app = this.app;
        app.handleEscKey = (e) => {
            if (e.key === 'Escape') app.closeImageModal();
        };
        app.handlePopState = () => {
            if (app.imageModal.classList.contains('show')) {
                app.closeImageModal();
                history.pushState(null, '', location.href);
            }
        };
        document.addEventListener('keydown', app.handleEscKey);
        window.addEventListener('popstate', app.handlePopState);
        history.pushState(null, '', location.href);
    }

    removeModalCloseHandlers() {
        const app = this.app;
        if (app.handleEscKey) {
            document.removeEventListener('keydown', app.handleEscKey);
            app.handleEscKey = null;
        }
        if (app.handlePopState) {
            window.removeEventListener('popstate', app.handlePopState);
            app.handlePopState = null;
        }
    }

    // Load entry images
    async loadEntryImages(entryId, imageUrls) {
        const container = document.getElementById(`images-${entryId}`);
        if (!container) return;
        
        for (const imageUrl of imageUrls) { 
            const img = document.createElement('img');
            const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imageUrl);
            img.className = 'image-thumbnail';
            img.dataset.src = proxiedUrl;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.alt = this.app.t('image') || 'image';
            img.onclick = () => this.showImageModal(proxiedUrl);

            this.app.addImageDeleteHandlers(img, imageUrl, entryId);
            container.appendChild(img);

            // Create observer lazily
            if (!this.app._imgObserver && 'IntersectionObserver' in window) {
                this.app._imgObserver = new IntersectionObserver((entries, obs) => {
                    entries.forEach(en => {
                        if (en.isIntersecting) {
                            const i = en.target;
                            if (i.dataset && i.dataset.src) {
                                i.src = i.dataset.src;
                                i.removeAttribute('data-src');
                                obs.unobserve(i);
                            }
                        }
                    });
                }, { rootMargin: '200px' });
            }

            if (this.app._imgObserver) {
                this.app._imgObserver.observe(img);
            } else {
                // Fallback: set proxied URL immediately
                img.src = proxiedUrl;
            }
        }
    }

    addImageDeleteHandlers(img, imageUrl, entryId) {
        const app = this.app;
        const entry = app.entries[app.selectedDate]?.find(e => e.id === entryId);
        const isOwnEntry = app.user && entry && entry.user_id === app.user.id;

        let longPressTimer;
        img.addEventListener('touchstart', (e) => {
            // Prevent default immediately to block browser's default touch behavior
            e.preventDefault();
            longPressTimer = setTimeout(() => {
                app.showImageActionsModal(imageUrl, entryId);
            }, 600);
        }, { passive: false });
        img.addEventListener('touchend', () => clearTimeout(longPressTimer), { passive: false });
        img.addEventListener('touchmove', () => clearTimeout(longPressTimer), { passive: false });
        img.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            app.showImageActionsModal(imageUrl, entryId);
        });
        img.oncontextmenu = () => false;
    }

    showImageContextMenu(e, imageUrl, entryId) {
        const app = this.app;
        app.currentImageUrl = imageUrl;
        app.currentImageEntryId = entryId;
        const menu = app.imageContextMenu;
        menu.style.left = `${e.pageX}px`;
        menu.style.top = `${e.pageY}px`;
        menu.classList.add('show');
        e.stopPropagation();
    }

    hideImageContextMenu() {
        this.app.imageContextMenu.classList.remove('show');
    }

    showImageActionsModal(imageUrl, entryId) {
        const app = this.app;
        app.currentImageUrl = imageUrl;
        app.currentImageEntryId = entryId;
        const entry = app.entries[app.selectedDate]?.find(e => e.id === entryId);
        const isOwnEntry = app.user && entry && entry.user_id === app.user.id;
        document.getElementById('deleteImageModalBtn').style.display = isOwnEntry ? 'block' : 'none';
        app.modalManager.show('imageActions');
    }

    hideImageActionsModal() {
        this.app.modalManager.hide('imageActions');
    }

    async shareImage(dateStr, entry) {
        const app = this.app;
        if (!app.currentImageUrl) return;
        this.hideImageContextMenu();
        this.hideImageActionsModal();
        const readableDate = app.formatDate(dateStr);
        const entryUrl = `${APP_URL}/?date=${dateStr}&entryId=${entry.id}`;
        const shareData = {
            title: `${app.t('appTitle')} • ${readableDate}`,
            text: `${app.t('sharedImages')} ${app.t('appTitle')}. ${app.t('lookOnSite')}:\n\n${entryUrl}\n\n`
        };

        if (navigator.canShare && navigator.canShare(shareData)) {
            try {
                await navigator.share(shareData);
            } catch (err) {
                console.error('Share failed:', err.message);
            }
        } else {
            console.log('File sharing not supported in this browser/OS combination.');
        }
    }

    confirmImageDelete() {
        const app = this.app;
        if (!app.currentImageUrl) return;
        this.hideImageContextMenu();
        this.hideImageActionsModal();
        if (confirm(app.t('deleteImageConfirm'))) {
            this.deleteImage(app.currentImageUrl, app.currentImageEntryId);
        }
    }

    async deleteImageFromStorage(imageUrl) {
        const app = this.app;
        const urlParts = imageUrl.split('/object/public/diary-images/');
        if (urlParts.length > 1) {
            const filePath = decodeURIComponent(urlParts[1]);
            await app.authManager.callDbAPI('delete_image', { fileName: filePath }, '/api/rpc/storage');
        }
    }

    async deleteAllUserImages() {
        const app = this.app;
        await app.authManager.callDbAPI(
            'delete_all_user_images',
            { userId: app.user.id },
            '/api/rpc/storage'
        );
    }

    async deleteImage(imageUrl, entryId) {
        const app = this.app;
        await this.deleteImageFromStorage(imageUrl);
        const entry = app.entries[app.selectedDate].find(e => e.id === entryId);
        console.log('entry', app.entries);
        if (entry && entry.images) {
            entry.images = entry.images.filter(img => img !== imageUrl);
            if (entry.images.length === 0) delete entry.images;

            const updateResult = await app.authManager.callDbAPI(
                'update_entry_images',
                {
                    id: entryId,
                    images: entry.images || null,
                    table: entry.type === 'poll' ? 'polls' : 'diary_entries'
                },
                '/api/rpc/diary'
            );

            if (updateResult?.error) {
                console.error('Error updating entry images:', updateResult.error);
                alert(app.t('alertImageProcessingFailed'));
                return;
            }

            if ((!entry.text || entry.text.trim() === '') && !entry.images && entry.type !== 'poll') {
                const deleteResult = await app.authManager.callDbAPI(
                    'delete_entry',
                    { entryId },
                    '/api/rpc/entries'
                );

                if (deleteResult?.error) {
                    console.error('Error deleting empty entry:', deleteResult.error);
                    alert(app.t('alertImageProcessingFailed'));
                    return;
                }

                app.entries[app.selectedDate] = app.entries[app.selectedDate].filter(e => e.id !== entryId);
                if (app.entries[app.selectedDate].length === 0) {
                    delete app.entries[app.selectedDate];
                }
            }
        }

        app.loadEntriesForMonth(app.currentDate.getFullYear(), app.currentDate.getMonth(), true);
        app.renderEntries(app.selectedDate);
        app.renderCalendar();
    }

    async deleteAvatar() {
        if (!this.app.user) return;
        if (!confirm(this.app.t('deleteAvatarConfirm'))) return;

        const result = await this.app.authManager.callDbAPI('get_user', { userId: this.app.user.id }, '/api/rpc/users');
            
        if (result?.error) {
            console.error(result.error);
            return;
        }

        if (!result.data.avatar_url) return;

        await this.deleteImageFromStorage(result.data.avatar_url);
        await this.app.authManager.callDbAPI('update_avatar', { userId: this.app.user.id }, '/api/rpc/users');

        if (this.app.user.user_metadata) {
            this.app.user.user_metadata.avatar_url = null;
        }

        const accountAvatarEl = document.getElementById('accountAvatar');
        if (!accountAvatarEl) return;
        const placeholder = document.createElement('div');
        accountAvatarEl.innerHTML = '';
        placeholder.className = 'account-avatar-placeholder';
        placeholder.textContent = (result.data.username || '?').trim().charAt(0).toUpperCase() || '?';
        accountAvatarEl.appendChild(placeholder);
        this.app.deleteAvatarBtn.classList.add('hidden');
        this.app.showToast(this.app.t('avatarDeleted'));
    }

    startEntryImageCompose(file) {
        const app = this.app;
        if (!file) return;

        if (file.size > MAX_IMAGE_FILE_SIZE) {
            // alert(app.t('imageTooLarge'));
            app.showToast(app.t('imageTooLarge'));
            return;
        }

        app.hideMobileOptions();
        app.setPendingEntryImageCompose(file);
        app.showEntryForm(true);
        app.imageUploadFlow = null;
    }

    startPrivateMessageImageCompose(file, contactUserId) {
        const app = this.app;
        if (!file) return;

        if (file.size > MAX_IMAGE_FILE_SIZE) {
            // alert(app.t('imageTooLarge'));
            app.showToast(app.t('imageTooLarge'));
            return;
        }

        app.hideMobileOptions();
        app.setPendingPrivateMessageImage(file, contactUserId);
        app.imageUploadFlow = null;
    }
}
