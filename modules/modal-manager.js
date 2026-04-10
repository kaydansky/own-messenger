export class ModalManager {
    constructor() {
        this.modals = new Map();
    }

    register(name, elementId, setupFn = null, cleanupFn = null) {
        this.modals.set(name, { elementId, setupFn, cleanupFn });
    }

    show(name) {
        const modal = this.modals.get(name);
        if (!modal) {
            console.warn(`Modal "${name}" not registered`);
            return;
        }

        const element = document.getElementById(modal.elementId);
        if (element) {
            element.classList.add('show');
            if (modal.setupFn) modal.setupFn();
        }
    }

    hide(name) {
        const modal = this.modals.get(name);
        if (!modal) {
            console.warn(`Modal "${name}" not registered`);
            return;
        }

        const element = document.getElementById(modal.elementId);
        if (element) {
            element.classList.remove('show');
            if (modal.cleanupFn) modal.cleanupFn();
        }
    }

    toggle(name) {
        const modal = this.modals.get(name);
        if (!modal) return;

        const element = document.getElementById(modal.elementId);
        if (!element) return;

        element.classList.toggle('show');
        if (element.classList.contains('show')) {
            if (modal.setupFn) modal.setupFn();
        } else if (modal.cleanupFn) {
            modal.cleanupFn();
        }
    }

    isVisible(name) {
        const modal = this.modals.get(name);
        if (!modal) return false;
        const element = document.getElementById(modal.elementId);
        return element ? element.classList.contains('show') : false;
    }
}
