import { format, isValid, parseISO } from 'date-fns';
import { ModernDatePicker } from './ModernDatePicker';

interface IsoDatePickerProps {
    /** Name of the field for screen readers. */
    ariaLabel: string;
    /** YYYY-MM-DD, '' = no date. */
    value: string;
    /** First and last day that can be picked, YYYY-MM-DD. */
    min?: string;
    max?: string;
    placeholder?: string;
    disabled?: boolean;
    onChange: (value: string) => void;
}

const toDate = (value?: string): Date | undefined => {
    const date = parseISO(value ?? '');
    return isValid(date) ? date : undefined;
};

/** The iDesk calendar for a field kept as YYYY-MM-DD: shown as DD/MM/YYYY. */
export function IsoDatePicker({ value, min, max, placeholder = 'Pilih tanggal', onChange, ...rest }: IsoDatePickerProps) {
    return (
        <ModernDatePicker
            {...rest} displayFormat="dd/MM/yyyy" placeholder={placeholder}
            value={toDate(value)} minDate={toDate(min)} maxDate={toDate(max)} onChange={(date) => onChange(format(date, 'yyyy-MM-dd'))}
        />
    );
}
