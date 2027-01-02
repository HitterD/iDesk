import {
    Bell, Calendar, Check, CircleAlert, CircleCheck, CircleX, Download, Eye, FileCheck, Hourglass, KeyRound, Package, PackageCheck, Pen, Printer, RefreshCw,
    ScanBarcode, ShieldCheck, Truck, Undo2, Upload, Wrench, type LucideIcon,
} from 'lucide-react';

/** Icon names used by `nextStep` (the mockup's names) mapped to lucide icons. */
const ICONS: Record<string, LucideIcon> = {
    alert: CircleAlert, barcode: ScanBarcode, bell: Bell, cal: Calendar, check: Check, checkC: CircleCheck, download: Download, eye: Eye,
    fileCheck: FileCheck, hourglass: Hourglass, key: KeyRound, package: Package, packageCheck: PackageCheck, pen: Pen, printer: Printer, refresh: RefreshCw,
    shield: ShieldCheck, truck: Truck, undo: Undo2, upload: Upload, wrench: Wrench, xC: CircleX,
};

export const stepIcon = (name: string | undefined): LucideIcon | null => (name ? ICONS[name] ?? null : null);
