import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseTheme, readTheme, subscribeTheme, THEME_CHOICES, type ThemeChoice } from '../../theme/themeStore';
import { SegmentedControl } from '../ui/SegmentedControl';

/** Light, Dark or Auto, in the account menu (D-226). It takes effect at the press. */
export function ThemeControl() {
  const { t } = useTranslation('common');
  const { choice } = useSyncExternalStore(subscribeTheme, readTheme);
  return (
    <SegmentedControl
      name="theme"
      variant="toggle"
      labelHidden
      label={t('theme.label')}
      value={choice}
      onChange={(value) => chooseTheme(value as ThemeChoice)}
      options={THEME_CHOICES.map((value) => ({ value, label: t(`theme.${value}`) }))}
    />
  );
}
