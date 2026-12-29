import { allowedAiChannels, knownAiChannels, toggleAllowedAiChannel } from '../features/aiChannelFilter.js';
import { buttonItem, overlayPanelItemListRenderer, showModal } from './ytUI.js';
import { t } from 'i18next';

/**
 * aiChannelsSettings.js — the channels aiChannelFilter.js has hidden so far,
 * to show one again that is on the list by mistake.
 */

const KEY = 'settings.options.uiSettings.options.aiChannels';

// Kept while the menu is open, so a toggle does not move the rows.
let _channels = [];

function showSetting(settingType, parameters) {
  const toggled = settingType === 'TOGGLE_AI_CHANNEL';
  if (toggled) toggleAllowedAiChannel(parameters.handle);
  else _channels = knownAiChannels();
  const allowed = allowedAiChannels();
  const buttons = _channels.length
    ? _channels.map(({ handle, name }, index) => {
      const shown = allowed.indexOf(handle) !== -1;
      return buttonItem(
        { title: name, subtitle: handle + ' · ' + t(KEY + (shown ? '.shown' : '.hidden')) },
        { icon: shown ? 'PERSON' : 'VISIBILITY_OFF' },
        [{ customAction: { action: 'TOGGLE_AI_CHANNEL', parameters: { handle, index } } }]
      );
    })
    // A modal with no rows reads as broken rather than as empty.
    : [buttonItem({ title: t(KEY + '.empty') }, { icon: null }, [{ signalAction: { signal: 'POPUP_BACK' } }])];
  showModal(
    { title: t(KEY + '.title'), subtitle: t(KEY + '.subtitle') },
    overlayPanelItemListRenderer(buttons, toggled ? Number(parameters.index) || 0 : 0),
    'tt-ai-channels',
    toggled
  );
}

export default showSetting;
