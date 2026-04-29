import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    saveImage,
    getUrl,
    deleteImage,
    deleteAllUserImages
} from '../../lib/storage.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const supabase = createUserClient(token);

    // Handle upload request body
    let action, fileName, blob, contentType;

    const requestBody = req.body || {};
    action = requestBody.action;
    fileName = requestBody.fileName;
    blob = requestBody.blob;
    contentType = (requestBody.contentType || 'image/jpeg').split(';')[0].trim();

    switch(action) {
        case 'save_image': {
            if (!fileName || !blob) {
                return res.status(400).json({ error: { message: 'fileName and blob are required' } });
            }

            // Some clients may send a data URL (data:image/jpeg;base64,....), not pure base64.
            const base64Payload = typeof blob === 'string'
                ? blob.replace(/^data:[^;]+;base64,/, '')
                : blob;

            // Convert base64 string to Buffer if sent as JSON
            const fileBlob = typeof base64Payload === 'string'
                ? Buffer.from(base64Payload, 'base64')
                : base64Payload;
            
            const result = await saveImage(supabase, fileName, fileBlob, contentType, token);
            return res.status(200).json(result);
        }
        case 'get_url': {
            if (!fileName) {
                return res.status(400).json({ error: { message: 'fileName is required' } });
            }
            const result = await getUrl(supabase, fileName);
            return res.status(200).json(result);
        }
        case 'delete_image': {
            if (!fileName) {
                return res.status(400).json({ error: { message: 'fileName is required' } });
            }
            const result = await deleteImage(supabase, fileName);
            return res.status(200).json(result);
        }
        case 'delete_all_user_images': {
            const { userId } = req.body || {};
            if (!userId) {
                return res.status(400).json({ error: { message: 'userId is required' } });
            }
            const result = await deleteAllUserImages(supabase, userId);
            return res.status(200).json(result);
        }
        default: {
            return res.status(400).json({ error: { message: 'Invalid action' } });
        }
    }
}