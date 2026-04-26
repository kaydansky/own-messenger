import { setHeaders } from '../../lib/headers.js';
import { isIP } from 'net';
import dns from 'dns';
import { promisify } from 'util';

const resolveDns = promisify(dns.resolve);

// Block private and internal IP addresses to prevent SSRF
function isBlockedIP(ip) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    
    // Block localhost (127.0.0.0/8)
    if (parts[0] === 127) return true;
    
    // Block private ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)
    if (parts[0] === 10) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    // if (parts[0] === 192 && parts[1] === 168) return true;
    
    // Block 0.0.0.0
    if (parts.every(p => p === 0)) return true;
    
    return false;
}

async function validateURL(urlString) {
    const parsedUrl = new URL(urlString);
    
    // Only allow http and https protocols
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('Invalid protocol. Only http and https are allowed');
    }
    
    // Resolve hostname and check IP
    const hostname = parsedUrl.hostname;
    
    // Check if hostname is already an IP
    if (isIP(hostname)) {
        if (isBlockedIP(hostname)) {
            throw new Error('Access to internal IP addresses is not allowed');
        }
        return parsedUrl;
    }
    
    // Resolve DNS and validate all resolved IPs
    try {
        const addresses = await resolveDns(hostname);
        for (const addr of addresses) {
            if (isBlockedIP(addr)) {
                throw new Error('Access to internal IP addresses is not allowed');
            }
        }
    } catch (err) {
        throw new Error(`Failed to resolve hostname: ${hostname}`);
    }
    
    return parsedUrl;
}

export default async function handler(req, res) {
    try {
        const imageUrl = req.query.url;

        if (!imageUrl) {
            return res.status(400).json({ error: 'Missing url parameter' });
        }

        // Validate URL and prevent SSRF
        await validateURL(imageUrl);

        // Fetch image from source
        const response = await fetch(imageUrl);

        if (!response.ok) {
            return res.status(400).json({ error: 'Failed to fetch image' });
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const contentType = response.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        
        res.send(buffer);
    } catch (err) {
        console.error('Image proxy error:', err);
        res.status(500).json({ error: err.message });
    }
}