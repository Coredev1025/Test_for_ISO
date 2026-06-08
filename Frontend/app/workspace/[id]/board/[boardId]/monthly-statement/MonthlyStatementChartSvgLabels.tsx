"use client";

function appendWordHardWrapped(word: string, maxCharsPerLine: number, out: string[]) {
  for (let i = 0; i < word.length; i += maxCharsPerLine) {
    out.push(word.slice(i, i + maxCharsPerLine));
  }
}

function wrapChartTickSegment(segment: string, maxCharsPerLine: number): string[] {
  const words = segment.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let current = '';

  const flushCurrent = () => {
    if (current) out.push(current);
    current = '';
  };

  const startNewLineWithWord = (word: string) => {
    if (word.length <= maxCharsPerLine) {
      current = word;
      return;
    }
    appendWordHardWrapped(word, maxCharsPerLine, out);
  };

  for (const word of words) {
    if (!current) {
      startNewLineWithWord(word);
      continue;
    }

    const candidate = `${current} ${word}`;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }

    flushCurrent();
    startNewLineWithWord(word);
  }

  flushCurrent();
  return out;
}

function clampChartTickLines(lines: string[], maxLines: number, maxCharsPerLine: number): string[] {
  if (lines.length <= maxLines) return lines;
  return [
    ...lines.slice(0, maxLines - 1),
    `${lines[maxLines - 1].slice(0, Math.max(0, maxCharsPerLine - 1))}…`,
  ];
}

export function MonthlyStatementChartXAxisTick({
  x,
  y,
  width,
  payload,
}: {
  x?: number;
  y?: number;
  width?: number;
  payload?: { value?: string };
}) {
  const raw = String(payload?.value ?? '');
  const tickFontSize = 14;
  const tickLineHeight = tickFontSize + 2;
  const availableWidth = typeof width === 'number' && width > 0 ? width : 84;
  const approxCharWidth = tickFontSize * 0.56;
  const maxCharsPerLine = Math.max(8, Math.floor((availableWidth - 6) / approxCharWidth));
  const maxLines = 4;

  const lines = raw
    .split('\n')
    .flatMap((segment) => wrapChartTickSegment(segment.trim(), maxCharsPerLine))
    .filter(Boolean);

  const clampedLines = clampChartTickLines(lines, maxLines, maxCharsPerLine);
  const startY = (y ?? 0) + 6;

  return (
    <text
      x={x}
      y={startY}
      textAnchor="middle"
      dominantBaseline="hanging"
      fill="hsl(var(--muted-foreground))"
      style={{
        overflow: 'visible',
        fontSize: tickFontSize,
        fontWeight: 400,
      }}
    >
      {clampedLines.map((line, index) => (
        <tspan key={`${line}-${index}`} x={x} dy={index === 0 ? 0 : tickLineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

export function MonthlyStatementChartBarValueLabel({
  formatCurrency,
  x,
  y,
  width: barWidth,
  height: barHeight,
  value,
}: {
  formatCurrency: (amount: number) => string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  value?: number;
}) {
  if (x == null || y == null || barWidth == null || barHeight == null || value == null) return null;
  const label = Number.isFinite(value) ? formatCurrency(value) : '';
  if (!label) return null;

  const cx = x + barWidth / 2;
  const valueFontSize = 22;
  const cy = Math.max(valueFontSize + 2, y - 10);

  return (
    <text
      x={cx}
      y={cy}
      textAnchor="middle"
      dominantBaseline="middle"
      fill="hsl(var(--foreground))"
      style={{ fontSize: valueFontSize, fontWeight: 400 }}
    >
      {label}
    </text>
  );
}
