// On GitHub Actions a failure also becomes an annotation of the run, which can
// be read without opening the log.
export const reportFailure = (title: string, message: string) => {
    if (process.env.GITHUB_ACTIONS) {
        const escape = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
        console.log(`\n::error title=${escape(title).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${escape(message.slice(0, 3500))}`);
    }
};
