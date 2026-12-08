import { ItemCategory } from '../../hardware-request/domain/enums/item-category.enum';

/** Categories that never become a registered asset (a case, a cable, a licence). Everything else, including hand-written items, still needs one code per unit. */
const NOT_ASSET_TRACKED: ReadonlySet<string> = new Set<string>([ItemCategory.ACCESSORY, ItemCategory.SOFTWARE]);

export function isAssetTracked(category: string | null | undefined): boolean {
    return !NOT_ASSET_TRACKED.has(category ?? '');
}
