#!/bin/bash

# IBD Backend Docker - View Logs Script

echo "📋 IBD Backend - Container Logs"
echo "================================"
echo ""
echo "Press Ctrl+C to exit"
echo ""

docker-compose logs -f ibd-backend
