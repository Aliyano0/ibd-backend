#!/bin/bash

# IBD Backend Docker - Rebuild Script

echo "🔨 Rebuilding IBD Backend container..."
echo ""

echo "🛑 Stopping existing container..."
docker-compose down

echo ""
echo "🗑️  Removing old images..."
docker-compose rm -f

echo ""
echo "🔨 Building new image (no cache)..."
docker-compose build --no-cache

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ Build complete"
    echo ""
    echo "🚀 Starting container..."
    docker-compose up -d

    if [ $? -eq 0 ]; then
        echo "✅ Container started successfully"
        echo ""
        echo "📋 View logs: ./docker-logs.sh"
    else
        echo "❌ Failed to start container"
        exit 1
    fi
else
    echo "❌ Failed to build image"
    exit 1
fi
