const express = require('express');
const axios = require('axios');
const sharp = require('sharp'); // For image processing
const NodeCache = require('node-cache');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

// Cache images for 24 hours (86400 seconds)
const imageCache = new NodeCache({ stdTTL: 86400, checkperiod: 3600 });

// Rate limiting - 100 requests per 15 minutes per IP
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: 'Too many requests from this IP, please try again later.'
});

app.use(limiter);

// CORS headers
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  next();
});

// Function to fetch Roblox asset image
async function fetchRobloxAsset(assetId) {
  try {
    // First, get the asset metadata
    const assetResponse = await axios.get(`https://assetdelivery.roblox.com/v2/asset/?id=${assetId}`, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const assetData = assetResponse.data;
    
    if (!assetData.locations || !assetData.locations[0]) {
      throw new Error('No asset locations found');
    }

    const location = assetData.locations[0].location;
    
    // Fetch the actual image
    const imageResponse = await axios.get(location, {
      responseType: 'arraybuffer',
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    return Buffer.from(imageResponse.data);
  } catch (error) {
    console.error(`Error fetching asset ${assetId}:`, error.message);
    throw error;
  }
}

// Function to process image (resize, optimize)
async function processImage(imageBuffer, width = 420, height = 420) {
  try {
    return await sharp(imageBuffer)
      .resize(width, height, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 } // Transparent background
      })
      .png({ quality: 90, compressionLevel: 6 })
      .toBuffer();
  } catch (error) {
    console.error('Error processing image:', error.message);
    throw error;
  }
}

// Main route to serve assets
app.get('/:assetId', async (req, res) => {
  const assetId = req.params.assetId;
  
  // Validate asset ID
  if (!/^\d+$/.test(assetId)) {
    return res.status(400).json({ error: 'Invalid asset ID format' });
  }

  const cacheKey = `asset_${assetId}`;
  
  try {
    // Check cache first
    let imageBuffer = imageCache.get(cacheKey);
    
    if (!imageBuffer) {
      console.log(`Fetching asset ${assetId} from Roblox...`);
      
      // Fetch from Roblox
      const rawImageBuffer = await fetchRobloxAsset(assetId);
      
      // Process the image
      imageBuffer = await processImage(rawImageBuffer);
      
      // Cache the processed image
      imageCache.set(cacheKey, imageBuffer);
      
      console.log(`Asset ${assetId} cached successfully`);
    } else {
      console.log(`Serving asset ${assetId} from cache`);
    }

    // Set appropriate headers
    res.set({
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400', // Cache for 24 hours
      'ETag': `"${assetId}"`,
      'Content-Length': imageBuffer.length
    });

    // Send the image
    res.send(imageBuffer);
    
  } catch (error) {
    console.error(`Failed to serve asset ${assetId}:`, error.message);
    
    // Return a 404 with error details
    res.status(404).json({ 
      error: 'Asset not found or failed to fetch',
      assetId: assetId,
      message: error.message
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  const cacheStats = imageCache.getStats();
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    cache: {
      keys: cacheStats.keys,
      hits: cacheStats.hits,
      misses: cacheStats.misses
    },
    memory: process.memoryUsage()
  });
});

// Cache management endpoints
app.get('/cache/clear/:assetId?', (req, res) => {
  const assetId = req.params.assetId;
  
  if (assetId) {
    const cacheKey = `asset_${assetId}`;
    imageCache.del(cacheKey);
    res.json({ message: `Cache cleared for asset ${assetId}` });
  } else {
    imageCache.flushAll();
    res.json({ message: 'All cache cleared' });
  }
});

// Error handler
app.use((error, req, res, next) => {
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Roblox Asset CDN Server running on port ${PORT}`);
  console.log(`📝 Usage: http://localhost:${PORT}/:assetId`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down server...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down server...');
  process.exit(0);
});