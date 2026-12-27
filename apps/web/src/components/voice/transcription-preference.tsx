import { SettingsRow } from "@/components/layout/settings";

export function TranscriptionPreference() {
  return (
    <SettingsRow
      label="Transcription service"
      description="Transcribe audio attachments locally in the desktop app."
      control={<span className="text-sm text-muted-foreground">Hex · Local</span>}
    />
  );
}
