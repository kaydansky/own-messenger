export class EventRegistry {
    constructor() {
        this._listeners = new WeakMap();
        this._targets = new Set();
    }

    add(target, type, listener, options) {
        if (!target || !type || !listener) return;

        const records = this._listeners.get(target) || [];
        const duplicate = records.some(r => r.type === type && r.listener === listener && r.options === options);
        if (duplicate) return;

        target.addEventListener(type, listener, options);
        records.push({ type, listener, options });
        this._listeners.set(target, records);
        this._targets.add(target);
    }

    remove(target, type, listener, options) {
        const records = this._listeners.get(target);
        if (!records) return;

        const index = records.findIndex(r => r.type === type && r.listener === listener && r.options === options);
        if (index < 0) return;

        target.removeEventListener(type, listener, options);
        records.splice(index, 1);

        if (records.length > 0) {
            this._listeners.set(target, records);
        } else {
            this._listeners.delete(target);
            this._targets.delete(target);
        }
    }

    removeAll(target) {
        const records = this._listeners.get(target);
        if (!records) return;

        for (const { type, listener, options } of records) {
            target.removeEventListener(type, listener, options);
        }

        this._listeners.delete(target);
        this._targets.delete(target);
    }

    clear() {
        for (const target of Array.from(this._targets)) {
            this.removeAll(target);
        }
    }
}
