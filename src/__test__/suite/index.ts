import * as path from 'path';
import Mocha from 'mocha';
import { glob } from 'glob';
import { reportFailure } from '../report-failure';

export async function run(): Promise<void> {
    const mocha = new Mocha({
        ui: 'tdd',
        color: true,
        timeout: 20000
    });

    const testsRoot = path.resolve(__dirname, '..');
    const files = await glob('**/*.test.js', { cwd: testsRoot });

    files.forEach((f) => mocha.addFile(path.resolve(testsRoot, f)));

    return new Promise((resolve, reject) => {
        try {
            const runner = mocha.run((failures) => {
                if (failures > 0) {
                    reject(new Error(`${failures} tests failed.`));
                } else {
                    resolve();
                }
            });
            runner.on('fail', (test, error) => reportFailure(test.title, error.stack || error.message));
        } catch (err) {
            reject(err);
        }
    });
}
