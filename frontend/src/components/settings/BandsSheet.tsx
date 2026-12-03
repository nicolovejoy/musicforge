// #410 A1: GroupsSection unchanged, inside a sheet. The sheet supplies the
// "Bands" title, so GroupsSection's own <h3> is suppressed.
import { GroupsSection } from '../GroupsSection';
import { SettingsSheet } from './SettingsSheet';

export function BandsSheet({ onClose }: { onClose: () => void }) {
  return (
    <SettingsSheet title="Bands" onClose={onClose}>
      <GroupsSection showHeading={false} />
    </SettingsSheet>
  );
}
