import { useId, useState } from 'react';
import { Box, Button, ButtonBase, LinearProgress, Typography } from '@mui/material';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import Panel from '../common/Panel';
import { ToneChip, toneOf } from '../common/Chips';
import { DASH, formatPercent } from './format';
import { BriefItem, MorningBrief, helsinkiDate, sortBriefItems } from '../../utils/morningBrief';
import { SIGNAL_RULES, StockSignals } from '../../utils/signals';
import { mono, tokens } from '../../theme';

interface MorningBriefCardProps {
  state: 'loading' | 'error' | 'ready';
  brief: MorningBrief | null;
  onOpen: (code: string, exchange: string) => void;
  today?: string;
}

// 'anthropic.claude-sonnet-5' -> 'Claude Sonnet 5' (older briefs);
// 'google/gemma-4-31B-it' -> 'gemma-4-31B-it'
const modelLabel = (model: string) => {
  if (!model.includes('claude-')) return model.split('/').pop() || 'a language model';
  const [family, ...version] = model.replace(/^.*?claude-/, '').split('-');
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)}${version.length ? ` ${version.join('.')}` : ''}`;
};

const formatDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const rsiTone = (rsi: number | null) => {
  if (rsi === null) return 'neutral';
  if (rsi > SIGNAL_RULES.rsiOverbought) return 'down';
  if (rsi < SIGNAL_RULES.rsiOversold) return 'up';
  return 'neutral';
};

const Cell = ({ children, align = 'right' }: { children: React.ReactNode; align?: 'left' | 'right' }) => (
  <Box component="td" sx={{ px: 1, py: 0.75, textAlign: align, borderTop: `1px solid ${tokens.rowLine}`, whiteSpace: 'nowrap', verticalAlign: 'top' }}>
    {children}
  </Box>
);

const Num = ({ value, tone }: { value: string; tone?: 'up' | 'down' | 'neutral' }) => (
  <Box component="span" sx={{ ...mono, color: tone === 'up' ? tokens.up : tone === 'down' ? tokens.down : 'inherit' }}>{value}</Box>
);

const SignalCells = ({ signals }: { signals: StockSignals }) => (
  <>
    <Cell><Num value={signals.close.toFixed(2)} /></Cell>
    <Cell><Num value={formatPercent(signals.dayChangePct)} tone={toneOf(signals.dayChangePct ?? 0)} /></Cell>
    <Cell><Num value={signals.rsi === null ? DASH : signals.rsi.toFixed(0)} tone={rsiTone(signals.rsi)} /></Cell>
    <Cell><Num value={formatPercent(signals.vsSma50Pct)} /></Cell>
    <Cell><Num value={formatPercent(signals.vsSma200Pct)} /></Cell>
    <Cell><Num value={signals.relVolume === null ? DASH : `${signals.relVolume.toFixed(1)}×`} /></Cell>
    <Cell><Num value={formatPercent(signals.fromHigh52wPct)} /></Cell>
    <Cell align="left">
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
        {signals.cross && <ToneChip tone={signals.cross === 'golden' ? 'up' : 'down'}>{signals.cross === 'golden' ? 'Golden cross' : 'Death cross'}</ToneChip>}
        {signals.setups.map(setup => (
          <Box key={setup.id} component="span" title={setup.reason}>
            <ToneChip tone={setup.side === 'long' ? 'up' : 'down'}>{`${setup.side === 'long' ? 'Long' : 'Short'} · ${setup.label}`}</ToneChip>
          </Box>
        ))}
        {!signals.cross && signals.setups.length === 0 && <Box component="span" sx={{ color: tokens.textSecondary }}>{DASH}</Box>}
      </Box>
    </Cell>
  </>
);

const Row = ({ item, onOpen }: { item: BriefItem; onOpen: MorningBriefCardProps['onOpen'] }) => (
  <tr>
    <Cell align="left">
      <ButtonBase
        onClick={() => onOpen(item.code, item.exchange)}
        aria-label={`Analyse ${item.code}`}
        sx={{ ...mono, fontWeight: 600, fontSize: 13, color: tokens.primary, borderRadius: '4px', px: 0.5, mx: -0.5, minHeight: 28 }}
      >
        {item.code}
      </ButtonBase>
      {item.name && (
        <Box component="span" sx={{ display: { xs: 'none', md: 'inline' }, ml: 1, color: tokens.textSecondary, fontSize: 12 }}>{item.name}</Box>
      )}
    </Cell>
    {item.signals ? (
      <SignalCells signals={item.signals} />
    ) : (
      <Box component="td" colSpan={8} sx={{ px: 1, py: 0.75, borderTop: `1px solid ${tokens.rowLine}`, color: tokens.textSecondary }}>
        {item.error ?? 'No data'}
      </Box>
    )}
  </tr>
);

const HEADERS = ['Close', 'Day', 'RSI', 'vs SMA50', 'vs SMA200', 'Volume', 'From 52w high'];

const MorningBriefCard = ({ state, brief, onOpen, today = helsinkiDate(new Date()) }: MorningBriefCardProps) => {
  const titleId = useId();
  const [open, setOpen] = useState(true);

  return (
    <Panel aria-labelledby={titleId} sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
        <Typography variant="h2" id={titleId}>Morning brief</Typography>
        {brief && (
          <Typography variant="body2" color="text.secondary">
            {brief.date === today ? formatDay(brief.date) : `Latest from ${formatDay(brief.date)}`}
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {brief && (
          <Button
            size="small"
            onClick={() => setOpen(value => !value)}
            endIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            aria-expanded={open}
            sx={{ minHeight: 36 }}
          >
            {open ? 'Hide' : 'Show'}
          </Button>
        )}
      </Box>

      {state === 'loading' && <LinearProgress aria-label="Loading the morning brief" />}

      {state === 'error' && (
        <Typography variant="body2" color="text.secondary">Couldn't load the morning brief. It will try again next time you open this page.</Typography>
      )}

      {state === 'ready' && !brief && (
        <Typography variant="body2" color="text.secondary">
          Your first brief arrives on the next weekday morning before 08:00 Finnish time. It checks your favourites, so it needs favourites and an EODHD key saved to your account.
        </Typography>
      )}

      {state === 'ready' && brief && open && (
        <>
          {brief.ai.length > 0 ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {brief.ai.map(ai => (
                <Box key={ai.model} component="section" aria-label={`Summary by ${modelLabel(ai.model)}`} sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {brief.ai.length > 1 && (
                    <Typography variant="caption" sx={{ fontWeight: 600, color: tokens.textSecondary, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                      {modelLabel(ai.model)}
                    </Typography>
                  )}
                  <Typography variant="body1">{ai.overview}</Typography>
                  {ai.stocks.length > 0 && (
                    <Box component="ul" sx={{ m: 0, pl: 2.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                      {ai.stocks.map(note => (
                        <Typography key={note.code} component="li" variant="body1">
                          <Box component="span" sx={{ ...mono, fontWeight: 600 }}>{note.code}</Box>
                          {` ${note.note}`}
                        </Typography>
                      ))}
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
          ) : (
            <Box component="ul" sx={{ m: 0, pl: 2.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              {brief.summary.map(line => (
                <Typography key={line} component="li" variant="body1">{line}</Typography>
              ))}
            </Box>
          )}
          <Box sx={{ overflowX: 'auto', mx: -1 }}>
            <Box component="table" sx={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
              <thead>
                <tr>
                  <Box component="th" scope="col" sx={{ px: 1, py: 0.5, textAlign: 'left', fontSize: 12, fontWeight: 600, color: tokens.textSecondary }}>Stock</Box>
                  {HEADERS.map(header => (
                    <Box key={header} component="th" scope="col" sx={{ px: 1, py: 0.5, textAlign: 'right', fontSize: 12, fontWeight: 600, color: tokens.textSecondary, whiteSpace: 'nowrap' }}>{header}</Box>
                  ))}
                  <Box component="th" scope="col" sx={{ px: 1, py: 0.5, textAlign: 'left', fontSize: 12, fontWeight: 600, color: tokens.textSecondary }}>Setups</Box>
                </tr>
              </thead>
              <tbody>
                {sortBriefItems(brief.items).map(item => (
                  <Row key={`${item.code}.${item.exchange}`} item={item} onOpen={onOpen} />
                ))}
              </tbody>
            </Box>
          </Box>
          <Typography variant="caption" color="text.secondary">
            {brief.ai.length > 0
              ? `${brief.ai.length > 1 ? 'Summaries' : 'Summary'} written by ${brief.ai.map(ai => modelLabel(ai.model)).join(' and ')} from the numbers in this table; check them before acting. Not investment advice. Hover a setup to see why it matched.`
              : 'Rule-based signals from the last close. Not investment advice. Hover a setup to see why it matched.'}
          </Typography>
        </>
      )}
    </Panel>
  );
};

export default MorningBriefCard;
