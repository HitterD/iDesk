/** The value of `promise`, or undefined when it has not settled within `ms`. The work itself goes on. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    let expire!: () => void;
    const expired = new Promise<undefined>((resolve) => {
        expire = () => resolve(undefined);
    });
    const timer = setTimeout(expire, Math.max(0, ms));
    try {
        return await Promise.race([promise, expired]);
    } finally {
        clearTimeout(timer);
    }
}
