export async function saveImage(supabase, fileName, blob) {
    const { data, error } = await supabase.storage
        .from('diary-images')
        .upload(fileName, blob);

    return { data, error }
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