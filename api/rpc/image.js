import { setHeaders } from '../../lib/headers.js';

export default async function handler(req, res) {
    try {
        const imageUrl = req.query.url;

        // Validate URL parameter
        if (!imageUrl) {
            return res.status(400).json({ error: 'Missing url parameter' });
        }

        // Validate URL format to prevent SSRF attacks
        let parsedUrl;
        try {
            parsedUrl = new URL(imageUrl);
            // Only allow http and https protocols
            if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
                return res.status(400).json({ error: 'Invalid protocol. Only http and https are allowed' });
            }
        } catch (e) {
            return res.status(400).json({ error: 'Invalid URL format' });
        }

        // Fetch image from source
        const response = await fetch(imageUrl);

        if (!response.ok) {
            return res.status(400).json({ error: 'Failed to fetch image' });
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        // Preserve original content-type or default to image/jpeg
        const contentType = response.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', contentType);
        
        // Set CORS headers for browser access
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        
        res.send(buffer);
    } catch (err) {
        console.error('Image proxy error:', err);
        res.status(500).json({ error: err.message });
    }
}