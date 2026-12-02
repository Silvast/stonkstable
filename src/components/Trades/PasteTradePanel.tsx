import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Button, LinearProgress, Link, Stack, TextField, Typography } from '@mui/material'
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined'
import dayjs from 'dayjs'
import Panel from '../common/Panel'
import { ToneChip } from '../common/Chips'
import { useTrades } from '../../context/TradesContext'
import { ParsedOrder, parseNordnetText } from '../../utils/nordnetParser'
import { OcrProgress, readScreenshots } from '../../utils/screenshotOcr'
import { formatMoney, todayIso } from '../../utils/trades'
import { mono, tokens } from '../../theme'
import { useSessionState } from '../../utils/useSessionState'

interface PasteTradePanelProps {
    /** changing this scrolls to the paste box and focuses it */
    focusSignal?: number;
    onSaved: (message: string, undo?: () => void) => void;
}

interface Draft {
    instrument: string;
    quantity: string;
    price: string;
    commission: string;
    date: string;
    currency: string;
    instrumentUrl?: string;
    account?: string;
}

const emptyDraft = (): Draft => ({
    instrument: '',
    quantity: '',
    price: '',
    commission: '',
    date: todayIso(),
    currency: 'EUR',
});

const draftFrom = (order: Partial<ParsedOrder>): Draft => ({
    instrument: order.instrument ?? '',
    quantity: order.quantity !== undefined ? `${order.quantity}` : '',
    price: order.price !== undefined ? `${order.price}` : '',
    commission: order.commission !== undefined ? `${order.commission}` : '',
    date: order.date ?? todayIso(),
    currency: order.currency ?? 'EUR',
    ...(order.instrumentUrl ? { instrumentUrl: order.instrumentUrl } : {}),
    ...(order.account ? { account: order.account } : {}),
});

const toNumber = (text: string): number | null => {
    const value = Number(text.replace(',', '.').trim());
    return Number.isFinite(value) ? value : null;
};

const PasteTradePanel = ({ focusSignal, onSaved }: PasteTradePanelProps): React.ReactElement => {
    const { addTrade, closeTrade, findOpenMatch, removeTrade } = useTrades();
    const [text, setText] = useSessionState('stonkstable:tradeDraft:text', () => '');
    const [draft, setDraft] = useSessionState<Draft>('stonkstable:tradeDraft:fields', emptyDraft);
    const [asNewPosition, setAsNewPosition] = useState(false);
    const pasteRef = useRef<HTMLTextAreaElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const [ocr, setOcr] = useState<OcrProgress | null>(null);
    const [ocrError, setOcrError] = useState('');
    const [dragging, setDragging] = useState(false);
    const instrumentRef = useRef<HTMLInputElement>(null);

    const parsed = useMemo(() => (text.trim() === '' ? null : parseNordnetText(text)), [text]);

    const readImages = async (files: File[]) => {
        const images = files.filter(file => file.type.startsWith('image/'));
        if (images.length === 0 || ocr) return;
        setOcrError('');
        setOcr({ current: 1, total: images.length, progress: 0 });
        try {
            const recognised = await readScreenshots(images, setOcr);
            if (recognised.trim() === '') setOcrError("Couldn't find any text in the screenshot.");
            else setText(recognised);
        } catch {
            setOcrError("Couldn't read the screenshot. Check your connection (the first time downloads the text recognition model) and try again.");
        } finally {
            setOcr(null);
        }
    };

    const onFilesChosen = (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        void readImages(files);
    };

    const onPasteImage = (event: React.ClipboardEvent) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/'));
        if (files.length === 0) return;
        event.preventDefault();
        void readImages(files);
    };

    const onDrop = (event: React.DragEvent) => {
        event.preventDefault();
        setDragging(false);
        void readImages(Array.from(event.dataTransfer?.files ?? []));
    };

    // a draft restored after a remount keeps its edits instead of being re-filled from the same paste
    const filledFrom = useRef(text);
    useEffect(() => {
        if (text === filledFrom.current) return;
        filledFrom.current = text;
        if (!parsed) return;
        setDraft(parsed.ok ? draftFrom(parsed.order) : draftFrom(parsed.partial));
        setAsNewPosition(false);
    }, [parsed, text, setDraft]);

    useEffect(() => {
        if (!focusSignal) return;
        pasteRef.current?.scrollIntoView?.({ block: 'center' });
        pasteRef.current?.focus();
    }, [focusSignal]);

    const quantity = toNumber(draft.quantity);
    // match against the edited instrument and quantity, not the originally parsed ones
    const match = parsed?.ok && quantity !== null && quantity > 0
        ? findOpenMatch({ ...parsed.order, instrument: draft.instrument, quantity })
        : null;
    const closesPosition = Boolean(match) && parsed?.ok === true && parsed.order.side === 'sell' && !asNewPosition;

    const price = toNumber(draft.price);
    const commission = toNumber(draft.commission) ?? 0;
    const ready = draft.instrument.trim() !== '' && quantity !== null && quantity > 0 && price !== null && price > 0 && /^\d{4}-\d{2}-\d{2}$/.test(draft.date);

    const set = (key: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement>) => {
        setDraft(previous => ({ ...previous, [key]: event.target.value }));
    };

    const clearAll = () => {
        setOcrError('');
        setText('');
        setDraft(emptyDraft());
        setAsNewPosition(false);
    };

    const save = () => {
        if (!ready || quantity === null || price === null) return;
        const leg = { price, commission: Math.max(0, commission), date: draft.date };

        if (closesPosition && match && parsed?.ok) {
            closeTrade(match.id, leg, quantity < match.quantity ? quantity : undefined);
            onSaved(`Closed ${draft.instrument.trim()}`);
        } else {
            const trade = addTrade({
                instrument: draft.instrument.trim(),
                quantity,
                currency: draft.currency,
                open: leg,
                ...(draft.instrumentUrl ? { instrumentUrl: draft.instrumentUrl } : {}),
                ...(draft.account ? { account: draft.account } : {}),
            });
            onSaved(`Saved ${trade.instrument}`, () => removeTrade(trade.id));
        }
        clearAll();
    };

    const missing = parsed && !parsed.ok ? parsed.missing : [];

    return (
        <Panel
            sx={{
                p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.75,
                ...(dragging ? { outline: `2px dashed ${tokens.primary}`, outlineOffset: -6 } : {}),
            }}
            onDragOver={(event: React.DragEvent) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
        >
            <Box>
                <Typography variant="h2">Add a trade</Typography>
                <Typography variant="body2" color="text.secondary">
                    Paste the order confirmation from Nordnet, or upload screenshots of the order details
                    (Toimeksiannon tiedot) from the app. Check the fields below before saving.
                </Typography>
            </Box>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
                <Button
                    variant="outlined"
                    startIcon={<PhotoCameraOutlinedIcon />}
                    onClick={() => fileRef.current?.click()}
                    disabled={ocr !== null}
                >
                    Upload screenshots
                </Button>
                <Typography variant="caption" color="text.secondary">
                    Read on your device, nothing is uploaded. Add both halves of a long order screen.
                </Typography>
                <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    data-testid="screenshot-input"
                    onChange={onFilesChosen}
                />
            </Box>

            {ocr && (
                <Box>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                        {ocr.total > 1 ? `Reading screenshot ${ocr.current} of ${ocr.total}…` : 'Reading screenshot…'}
                    </Typography>
                    <LinearProgress
                        variant={ocr.progress > 0 ? 'determinate' : 'indeterminate'}
                        value={((ocr.current - 1 + ocr.progress) / ocr.total) * 100}
                    />
                </Box>
            )}

            {ocrError && <Typography variant="body2" color="error">{ocrError}</Typography>}

            <TextField
                inputRef={pasteRef}
                label="Paste a Nordnet order confirmation"
                placeholder="Vahvista toimeksianto"
                multiline
                minRows={6}
                value={text}
                onChange={event => setText(event.target.value)}
                onPaste={onPasteImage}
                sx={{ '& .MuiInputBase-input': { ...mono, fontSize: 13, whiteSpace: 'pre-wrap' } }}
            />

            {parsed?.ok && (
                <Box sx={{ ...mono, fontSize: 13, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                    <ToneChip tone={parsed.order.side === 'buy' ? 'up' : 'down'}>{parsed.order.side === 'buy' ? 'Buy' : 'Sell'}</ToneChip>
                    <span>{`${parsed.order.quantity} × ${formatMoney(parsed.order.price, parsed.order.currency)}`}</span>
                    <span>{parsed.order.instrument}</span>
                    {parsed.order.account && <Box component="span" sx={{ color: tokens.textSecondary }}>{parsed.order.account}</Box>}
                </Box>
            )}

            {parsed?.ok && parsed.warnings.length > 0 && (
                <Typography variant="caption" color="text.secondary">{parsed.warnings.join('. ')}</Typography>
            )}

            {!parsed?.ok && text.trim() !== '' && (
                <Typography variant="body2" color="text.secondary">
                    Couldn't find price and quantity in this text. Fill them in below or paste the whole confirmation.
                </Typography>
            )}

            {closesPosition && match && (
                <Typography variant="body2" color="text.secondary">
                    {`This closes your open position in ${match.instrument} (${match.quantity} bought at ${match.open.price.toFixed(2)} on ${dayjs(match.open.date).format('D MMM')}).`}
                </Typography>
            )}

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap>
                <TextField
                    inputRef={instrumentRef}
                    label="Instrument"
                    value={draft.instrument}
                    onChange={set('instrument')}
                    error={missing.includes('instrument')}
                    sx={{ flex: { sm: '2 1 240px' } }}
                />
                <TextField
                    label="Quantity"
                    value={draft.quantity}
                    onChange={set('quantity')}
                    error={missing.includes('quantity')}
                    inputProps={{ inputMode: 'numeric' }}
                    sx={{ flex: { sm: '1 1 120px' } }}
                />
                <TextField
                    label="Price per unit"
                    value={draft.price}
                    onChange={set('price')}
                    error={missing.includes('price')}
                    inputProps={{ inputMode: 'decimal' }}
                    sx={{ flex: { sm: '1 1 150px' } }}
                />
                <TextField
                    label="Commission"
                    value={draft.commission}
                    onChange={set('commission')}
                    inputProps={{ inputMode: 'decimal' }}
                    sx={{ flex: { sm: '1 1 130px' } }}
                />
                <TextField
                    label={closesPosition ? 'Sold on' : 'Date'}
                    type="date"
                    value={draft.date}
                    onChange={set('date')}
                    InputLabelProps={{ shrink: true }}
                    sx={{ flex: { sm: '1 1 170px' } }}
                />
            </Stack>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
                <Button variant="contained" onClick={save} disabled={!ready}>{closesPosition ? 'Close position' : 'Save'}</Button>
                <Button onClick={clearAll} disabled={text === '' && draft.instrument === ''}>Clear</Button>
                {closesPosition && (
                    <Link component="button" type="button" underline="hover" onClick={() => setAsNewPosition(true)} sx={{ fontSize: 13 }}>
                        Save as a new open position instead
                    </Link>
                )}
                <Link
                    component="button"
                    type="button"
                    underline="hover"
                    onClick={() => { setText(''); setAsNewPosition(false); instrumentRef.current?.focus(); }}
                    sx={{ ml: 'auto', fontSize: 13 }}
                >
                    Enter manually
                </Link>
            </Box>
        </Panel>
    )
}

export default PasteTradePanel