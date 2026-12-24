# manage.sh steering

- The teacher uses 11434 and diagnostician uses 11435. Both read the same model store and request indefinite retention.
- Check each /api/ps for dictalm-he-chat:latest and inspect RAM after approved startup. restart-ollama targets the primary service only.
- start-diagnostician checks /api/ps after preload. A nonzero result requires checking logs/diagnostician.log. A listening socket alone cannot verify model readiness.
