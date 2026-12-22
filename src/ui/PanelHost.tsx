import { panel } from '../state/store';
import { PlaylistPanel } from './PlaylistPanel';
import { SettingsPanel } from './SettingsPanel';
import type { UiActions } from './types';

export function PanelHost({ actions }: { actions: UiActions }) {
  const id = panel.value;
  if (id === 'playlist') {
    return <PlaylistPanel actions={actions} />;
  }
  if (id === 'settings') {
    return <SettingsPanel actions={actions} />;
  }
  return null;
}
