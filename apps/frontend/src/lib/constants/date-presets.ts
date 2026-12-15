/**
 * Date range presets for reports and filters
 */
import { format } from 'date-fns';

export interface DatePreset {
    label: string;
    getValue: () => { startDate: string; endDate: string };
}

/** Local calendar day as yyyy-MM-dd (toISOString would give the previous day before 07:00 WIB). */
const formatDate = (date: Date): string => format(date, 'yyyy-MM-dd');

export const DATE_PRESETS: DatePreset[] = [
    {
        label: 'Hari ini',
        getValue: () => {
            const today = new Date();
            return {
                startDate: formatDate(today),
                endDate: formatDate(today),
            };
        },
    },
    {
        label: 'Kemarin',
        getValue: () => {
            const yesterday = new Date();
            yesterday.setDate(yesterday.getDate() - 1);
            return {
                startDate: formatDate(yesterday),
                endDate: formatDate(yesterday),
            };
        },
    },
    {
        label: '7 hari terakhir',
        getValue: () => {
            const end = new Date();
            const start = new Date();
            start.setDate(start.getDate() - 7);
            return {
                startDate: formatDate(start),
                endDate: formatDate(end),
            };
        },
    },
    {
        label: '30 hari terakhir',
        getValue: () => {
            const end = new Date();
            const start = new Date();
            start.setDate(start.getDate() - 30);
            return {
                startDate: formatDate(start),
                endDate: formatDate(end),
            };
        },
    },
    {
        label: '90 hari terakhir',
        getValue: () => {
            const end = new Date();
            const start = new Date();
            start.setDate(start.getDate() - 90);
            return {
                startDate: formatDate(start),
                endDate: formatDate(end),
            };
        },
    },
    {
        label: 'Bulan ini',
        getValue: () => {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            return {
                startDate: formatDate(start),
                endDate: formatDate(now),
            };
        },
    },
    {
        label: 'Bulan lalu',
        getValue: () => {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0);
            return {
                startDate: formatDate(start),
                endDate: formatDate(end),
            };
        },
    },
    {
        label: 'Tahun ini',
        getValue: () => {
            const now = new Date();
            const start = new Date(now.getFullYear(), 0, 1);
            return {
                startDate: formatDate(start),
                endDate: formatDate(now),
            };
        },
    },
];

export const getDefaultDateRange = () => DATE_PRESETS[3].getValue(); // Last 30 days

export default DATE_PRESETS;
