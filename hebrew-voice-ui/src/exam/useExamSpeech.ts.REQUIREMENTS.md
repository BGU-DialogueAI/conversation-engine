# useExamSpeech.ts requirements

- Play Hebrew text and transcribe microphone input for editing.
- Release capture and playback resources on cancellation.
- Handle microphone denial, blocked playback, immediate transcription status and responses over 2000 characters.
- Apply the selected BlueTTS voice to every synthesized chunk.
