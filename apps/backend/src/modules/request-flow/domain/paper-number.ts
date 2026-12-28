const PAPER_QR = /^(.+)\/v(\d+)$/;

/**
 * Whether the paper already shows the number the request has now. Its QR names the ticket and the document version it
 * was printed from: a paper of another ticket, a draft printed before submitting (no number yet), an unreadable QR, or
 * a version older than the last number change does not, and the number is printed over it (Q17).
 */
export function paperShowsNumber(qr: string | undefined, ticketNumber: string, numberChangedIn: number | null): boolean {
    const match = PAPER_QR.exec(qr?.trim() ?? '');
    return Boolean(match) && match![1] === ticketNumber && Number(match![2]) >= (numberChangedIn ?? 1);
}
