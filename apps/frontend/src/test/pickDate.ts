import { fireEvent, screen } from '@testing-library/react';
import { differenceInCalendarMonths, parse, parseISO } from 'date-fns';

const trigger = (field: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^${field}, `) });

/** Opens a field's iDesk calendar on the month of `iso` and returns that day's button. */
export function dayButton(field: string, iso: string): HTMLButtonElement {
    fireEvent.click(trigger(field));
    const date = parseISO(iso);
    const shown = parse(document.querySelector('.calendar-title')!.textContent!, 'MMMM yyyy', new Date());
    const months = differenceInCalendarMonths(date, shown);
    for (let i = 0; i < Math.abs(months); i += 1) fireEvent.click(screen.getByRole('button', { name: months > 0 ? 'Next month' : 'Previous month' }));
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.calendar-day:not(.outside-month)')).find((el) => el.textContent === String(date.getDate()))!;
}

/** Picks a day as a user does; fails when the calendar does not allow it. */
export function pickDate(field: string, iso: string): void {
    const day = dayButton(field, iso);
    if (day.disabled) throw new Error(`${field}: ${iso} cannot be picked`);
    fireEvent.click(day);
}
