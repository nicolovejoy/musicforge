import { useUserProfile } from '@/contexts/UserProfileContext';
import { ToggleSwitch } from './ToggleSwitch';
import { MAILING_LISTS, resolveMailingListSubscriptions } from '@/utils/mailingListsLogic';

/**
 * Settings → Account → Email lists (#398). The consent gate (#580) asks the
 * same question once at sign-up and writes the same profile field.
 */
export function MailingListsSettingsSection() {
  const { mailingLists, setMailingListItem } = useUserProfile();
  const subscriptions = resolveMailingListSubscriptions(mailingLists);

  return (
    <div className="space-y-2">
      {MAILING_LISTS.map(list => (
        <label
          key={list.id}
          className="flex items-center justify-between p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none"
        >
          <div>
            <span className="text-sm text-ink-hover block">{list.label}</span>
            {list.description ? <span className="text-xs text-ink-muted">{list.description}</span> : null}
          </div>
          <ToggleSwitch
            checked={subscriptions[list.id]}
            onChange={next => setMailingListItem(list.id, next)}
            ariaLabel={`Subscribe to ${list.label}`}
          />
        </label>
      ))}
    </div>
  );
}
