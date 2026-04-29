import { createAdminClient } from './supabase-server.js';

function normalizeStoragePath(fileName = '') {
    return String(fileName)
        .trim()
        .replace(/^\/+/, '')
        .replace(/\/+/g, '/');
}

function getOwnerIdFromPath(path) {
    const parts = path.split('/').filter(Boolean);

    // avatars/{userId}/{file}
    if (parts[0] === 'avatars') {
        return parts[1] || '';
    }

    // {userId}/{file}
    return parts[0] || '';
}

function splitFolderAndName(path) {
    const parts = path.split('/').filter(Boolean);
    const file = parts.pop() || '';
    const folder = parts.join('/');
    return { folder, file };
}

export async function saveImage(supabase, fileName, blob, contentType = 'image/jpeg', authToken = '') {
    // Upload through Supabase SDK with explicit contentType
    // (authToken kept in signature for backward compatibility)
    const uploadPayload = typeof blob === 'string' ? Buffer.from(blob, 'base64') : blob;

    const { data, error } = await supabase.storage
        .from('diary-images')
        .upload(fileName, uploadPayload, {
            contentType,
            upsert: false
        });

    return { data, error };
}

export async function getUrl(supabase, fileName) {
    const { data: { publicUrl } } = await supabase.storage
        .from('diary-images')
        .getPublicUrl(fileName);

    return { publicUrl };
}

export async function deleteImage(supabase, fileName) {
    const normalizedPath = normalizeStoragePath(fileName);

    if (!normalizedPath) {
        return { data: null, error: { message: 'fileName is required' } };
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user?.id) {
        return { data: null, error: userError || { message: 'Unauthorized' } };
    }

    const ownerId = getOwnerIdFromPath(normalizedPath);
    if (!ownerId || ownerId !== userData.user.id) {
        return { data: null, error: { message: 'Forbidden: you can delete only your own images' } };
    }

    const admin = createAdminClient();
    const { folder, file } = splitFolderAndName(normalizedPath);

    // Verify object exists before attempting delete, otherwise remove() may return [] silently.
    const { data: listedFiles, error: listError } = await admin.storage
        .from('diary-images')
        .list(folder || undefined, { search: file, limit: 100 });

    if (listError) {
        return { data: null, error: listError };
    }

    const exists = (listedFiles || []).some(item => item.name === file);
    if (!exists) {
        return { data: null, error: { message: `File not found: ${normalizedPath}` } };
    }

    const { data, error } = await admin.storage
        .from('diary-images')
        .remove([normalizedPath]);

    if (error) {
        return { data: null, error };
    }

    return { data, error: null };
}

export async function deleteAllUserImages(supabase, userId) {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user?.id) {
        return { data: null, error: userError || { message: 'Unauthorized' } };
    }

    if (userData.user.id !== userId) {
        return { data: null, error: { message: 'Forbidden: you can delete only your own images' } };
    }

    const admin = createAdminClient();
    const { data: files, error: listError } = await admin.storage
        .from('diary-images')
        .list(userId);

    if (listError) {
        return { data: null, error: listError };
    }

    if (files && files.length > 0) {
        const filePaths = files.map(file => `${userId}/${file.name}`);
        const { data, error } = await admin.storage
            .from('diary-images')
            .remove(filePaths);

        return { data, error };
    }

    return { data: null, error: null };
}
