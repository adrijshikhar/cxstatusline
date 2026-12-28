import { Volume2, VolumeX } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { onSoundChange, playKey, setSound, soundIsOn } from "./sound";

export function SoundToggle(): ReactNode {
  const on = useSyncExternalStore(onSoundChange, soundIsOn, () => true);
  const Icon = on ? Volume2 : VolumeX;
  return (
    <button type="button" className="sound-toggle" role="switch" aria-label="Sound of the keys" aria-checked={on} title={on ? "Mute the keys" : "Turn the sound of the keys on"}
      onClick={() => { setSound(!on); void playKey("press", " "); }}>
      <Icon size={16} aria-hidden /><span>Sound</span><i className="switch" />
    </button>
  );
}
