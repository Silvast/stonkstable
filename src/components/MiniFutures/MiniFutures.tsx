import { IconButton, Link, Tooltip } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { nordnetMiniFuturesUrl } from '../../utils/nordnet';
import { tokens } from '../../theme';

interface MiniFuturesLinkProps {
  code: string;
  name: string;
  /** an icon button for tight table rows instead of a labelled chip */
  compact?: boolean;
}

const chipSx = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 0.5,
  minHeight: 32,
  px: 1.25,
  borderRadius: '8px',
  border: `1px solid ${tokens.border}`,
  bgcolor: tokens.panel,
  fontSize: 13,
  fontWeight: 500,
  color: tokens.primary,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
  '&:hover': { bgcolor: tokens.primaryTint },
} as const;

/**
 * Nordnet's EUR mini futures search for the company. Nordnet doesn't say which
 * stocks have mini futures, so for some stocks the search comes back empty.
 */
const MiniFuturesLink = ({ code, name, compact = false }: MiniFuturesLinkProps) => {
  const href = nordnetMiniFuturesUrl(name);
  const label = `${code} mini futures on Nordnet (opens in a new tab)`;

  if (compact) {
    return (
      <Tooltip title="Mini futures on Nordnet">
        <IconButton component="a" href={href} target="_blank" rel="noopener noreferrer" aria-label={label} sx={{ width: 40, height: 40, color: tokens.primary }}>
          <OpenInNewIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    );
  }

  return (
    <Link href={href} target="_blank" rel="noopener noreferrer" aria-label={label} sx={chipSx}>
      Mini futures
      <OpenInNewIcon sx={{ fontSize: 14 }} />
    </Link>
  );
};

export default MiniFuturesLink;
