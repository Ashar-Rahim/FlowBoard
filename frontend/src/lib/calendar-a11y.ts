import type { ViewMountArg } from '@fullcalendar/core';

/**
 * FullCalendar draws its toolbar chevrons as `role="img"` with no name; the buttons
 * around them carry the label. Hide the icons from assistive tech (axe: role-img-alt).
 */
export function hideCalendarIcons(arg: ViewMountArg) {
  arg.el
    .closest('.fc')
    ?.querySelectorAll('.fc-icon')
    .forEach((icon) => icon.setAttribute('aria-hidden', 'true'));
}
