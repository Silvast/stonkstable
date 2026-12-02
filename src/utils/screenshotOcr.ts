/**
 * Reads the text of screenshots in the browser with Tesseract.js.
 * Nothing is uploaded: the images stay on the device. The first run downloads
 * the OCR engine and the Finnish language model (about 4 MB) from the jsDelivr
 * CDN, after which the browser serves them from its cache.
 */

export interface OcrProgress {
    /** 1-based index of the screenshot being read */
    current: number;
    total: number;
    /** 0..1 within the current screenshot */
    progress: number;
}

/** Light text on a dark background reads poorly, so dark-mode screenshots are inverted first. */
async function prepareImage(file: Blob): Promise<Blob | HTMLCanvasElement> {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
    try {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d');
        if (!context) return file;
        context.drawImage(bitmap, 0, 0);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const { data } = image;

        let luminance = 0;
        let samples = 0;
        for (let index = 0; index < data.length; index += 4 * 16) {
            luminance += 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
            samples += 1;
        }
        if (samples === 0 || luminance / samples >= 128) return file;

        for (let index = 0; index < data.length; index += 4) {
            data[index] = 255 - data[index];
            data[index + 1] = 255 - data[index + 1];
            data[index + 2] = 255 - data[index + 2];
        }
        context.putImageData(image, 0, 0);
        return canvas;
    } catch {
        return file;
    }
}

/** Returns the text of every screenshot, in the given order, separated by blank lines. */
export async function readScreenshots(files: Blob[], onProgress?: (progress: OcrProgress) => void): Promise<string> {
    const { createWorker } = await import('tesseract.js');
    let current = 0;
    const worker = await createWorker('fin', 1, {
        logger: message => {
            if (message.status === 'recognizing text' && current > 0) {
                onProgress?.({ current, total: files.length, progress: message.progress });
            }
        },
    });

    try {
        const texts: string[] = [];
        for (const file of files) {
            current += 1;
            onProgress?.({ current, total: files.length, progress: 0 });
            const { data } = await worker.recognize(await prepareImage(file));
            texts.push(data.text.trim());
        }
        return texts.join('\n\n');
    } finally {
        await worker.terminate();
    }
}
