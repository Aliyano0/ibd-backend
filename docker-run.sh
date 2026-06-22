#!/bin/bash

# IBD Backend Docker Build and Run Script
# This script builds and runs the Docker container for ibd-backend

set -e

echo "🐳 IBD Backend - Docker Setup"
echo "=============================="
echo ""

# Check if .env file exists
if [ ! -f .env ]; then
    echo "❌ Error: .env file not found"
    echo "📝 Please create a .env file from .env.example"
    echo ""
    echo "Run: cp .env.example .env"
    echo "Then edit .env with your actual values"
    exit 1
fi

echo "✅ Environment file found"
echo ""

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo "❌ Error: Docker is not installed"
    echo "Please install Docker from https://docs.docker.com/get-docker/"
    exit 1
fi

echo "✅ Docker is installed"
echo ""

# Check if Docker Compose is installed
if ! command -v docker-compose &> /dev/null; then
    echo "❌ Error: Docker Compose is not installed"
    echo "Please install Docker Compose from https://docs.docker.com/compose/install/"
    exit 1
fi

echo "✅ Docker Compose is installed"
echo ""

# Build the Docker image
echo "🔨 Building Docker image..."
docker-compose build

if [ $? -eq 0 ]; then
    echo "✅ Docker image built successfully"
else
    echo "❌ Failed to build Docker image"
    exit 1
fi

echo ""

# Start the container
echo "🚀 Starting container..."
docker-compose up -d

if [ $? -eq 0 ]; then
    echo "✅ Container started successfully"
else
    echo "❌ Failed to start container"
    exit 1
fi

echo ""

# Wait for container to be healthy
echo "⏳ Waiting for container to be healthy..."
sleep 5

# Check container status
if docker-compose ps | grep -q "Up"; then
    echo "✅ Container is running"
    echo ""

    # Show container info
    echo "📊 Container Status:"
    docker-compose ps
    echo ""

    # Show logs
    echo "📋 Recent Logs:"
    docker-compose logs --tail=20
    echo ""

    echo "✅ Setup Complete!"
    echo ""
    echo "🌐 API is running at: http://localhost:5000"
    echo "📊 Health check: http://localhost:5000/api/v1/health"
    echo ""
    echo "📝 Useful commands:"
    echo "  - View logs: docker-compose logs -f"
    echo "  - Stop container: docker-compose down"
    echo "  - Restart: docker-compose restart"
    echo "  - Shell access: docker-compose exec ibd-backend sh"
else
    echo "❌ Container is not running"
    echo ""
    echo "📋 Container logs:"
    docker-compose logs
    exit 1
fi
