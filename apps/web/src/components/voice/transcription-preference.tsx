import { OptionSelect } from "@/components/forms/option-select";
import { SettingsRow } from "@/components/layout/settings";
import { preferences, usePreference } from "@/lib/device-preferences";

export function TranscriptionPreference() {
  const provider = usePreference(preferences.transcriptionProvider);
  return (
    <SettingsRow
      label="Transcription service"
      htmlFor="transcription-service"
      description="Used when you transcribe an audio attachment. Hex runs locally in the desktop app. Recording voice notes works on every device."
      control={
        <div className="grid w-44">
          <OptionSelect
            value={provider}
            options={[{ value: "hex", label: "Hex · Local" }]}
            onChange={() => preferences.transcriptionProvider.write("hex")}
            trigger={{ id: "transcription-service", width: "fill" }}
          />
        </div>
      }
    />
  );
}
