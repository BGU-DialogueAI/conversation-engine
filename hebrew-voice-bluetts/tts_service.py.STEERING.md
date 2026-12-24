# tts_service.py steering

- Resolve names through VOICE_FILES and cache compatible styles under the inference lock. Pass style per call to avoid cross-client mutation. Test the default and alternate voices.
