#!/bin/bash

# IBD Backend Docker - Status Check Script

echo "📊 IBD Backend - Container Status"
echo "=================================="
echo ""

# Check if container is running
if docker-compose ps | grep -q "ibd-backend"; then
    echo "✅ Container Status:"
    docker-compose ps
    echo ""

    # Check health status
    HEALTH=$(docker inspect --format='{{.State.Health.Status}}' ibd-backend 2>/dev/null)
    if [ ! -z "$HEALTH" ]; then
        echo "💚 Health Status: $HEALTH"
    fi
    echo ""

    # Show resource usage
    echo "📈 Resource Usage:"
    docker stats --no-stream ibd-backend
    echo ""

    # Test API endpoint
    echo "🌐 Testing API..."
    HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:5000/api/v1/health 2>/dev/null)
    if [ "$HTTP_CODE" = "200" ]; then
        echo "✅ API is responding (HTTP 200)"
    else
        echo "⚠️  API returned HTTP $HTTP_CODE"
    fi
    echo ""

    echo "📝 Useful commands:"
    echo "  - View logs: ./docker-logs.sh"
    echo "  - Stop: ./docker-stop.sh"
    echo "  - Rebuild: ./docker-rebuild.sh"
    echo "  - Shell access: docker-compose exec ibd-backend sh"
else
    echo "❌ Container is not running"
    echo ""
    echo "💡 Start the container with: ./docker-run.sh"
fi
