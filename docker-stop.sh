#!/bin/bash

# IBD Backend Docker - Stop Script

echo "🛑 Stopping IBD Backend container..."
echo ""

docker-compose down

if [ $? -eq 0 ]; then
    echo "✅ Container stopped successfully"
else
    echo "❌ Failed to stop container"
    exit 1
fi
