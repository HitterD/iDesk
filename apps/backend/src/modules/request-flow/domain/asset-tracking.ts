import { ItemCategory } from '../../hardware-request/domain/enums/item-category.enum';

/** Categories that never become a registered asset (a case, a cable, a licence). Everything else, including hand-written items, still needs one code per unit. */
const NOT_ASSET_TRACKED: ReadonlySet<string> = new Set<string>([ItemCategory.ACCESSORY, ItemCategory.SOFTWARE]);

/** Categories whose units must always carry an asset code; the technician cannot waive it. Anything else (OTHER, hand-written, no category) may be reported as having no code. */
const CODE_MANDATORY: ReadonlySet<string> = new Set<string>([ItemCategory.LAPTOP, ItemCategory.DESKTOP, ItemCategory.MONITOR, ItemCategory.NETWORK]);

export function mayHaveNoAssetCode(category: string | null | undefined): boolean {
    return !CODE_MANDATORY.has(category ?? '');
}

export function isAssetTracked(category: string | null | undefined): boolean {
    return !NOT_ASSET_TRACKED.has(category ?? '');
}
