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

    return { publicUrl }
}

export async function deleteImage(supabase, fileName) {
    const { data, error } = await supabase.storage
        .from('diary-images')
        .remove([fileName]);

    return { data, error }
}

export async function deleteAllUserImages(supabase, userId) {
    const { data: files, error: listError } = await supabase.storage
        .from('diary-images')
        .list(userId);

    if (listError) {
        return { data: null, error: listError };
    }

    if (files && files.length > 0) {
        const filePaths = files.map(file => `${userId}/${file.name}`);
        const { data, error } = await supabase.storage
            .from('diary-images')
            .remove(filePaths);

        return { data, error };
    }

    return { data: null, error: null };
}