import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  CSV_MAX_FILE_BYTES,
  TF_LONG,
  checkCsvCaps,
  getCsvMeta,
  makeSymbolId,
  saveCsv,
  TIMEFRAME_MS,
} from '../data';
import {
  FIELDS,
  buildCandles,
  detectDateOrder,
  detectDecimal,
  detectDelimiter,
  detectHeader,
  detectTimeframe,
  guessMapping,
  jsonToTable,
  mappingComplete,
  parseDelimited,
  sanitizeDatasetName,
  stripBom,
  type DecimalMark,
  type Delimiter,
  type Field,
  type Mapping,
  type TimeUnit,
  type TimeZoneSpec,
} from '../data/csv-parse';
import { Modal } from './ui';
import './datasource.css';

const FIELD_LABEL: Record<Field, string> = {
  time: 'Time',
  open: 'Open',
  high: 'High',
  low: 'Low',
  close: 'Close',
  volume: 'Volume',
};

const ZONES: { value: string; label: string; spec: TimeZoneSpec }[] = [
  { value: 'utc', label: 'UTC', spec: { kind: 'utc' } },
  { value: 'local', label: 'Browser local time', spec: { kind: 'local' } },
  ...[-480, -420, -360, -300, -240, -180, -60, 60, 120, 180, 240, 330, 480, 540, 600].map((m) => ({
    value: String(m),
    label: `UTC${m < 0 ? '-' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`,
    spec: { kind: 'offset', minutes: m } as TimeZoneSpec,
  })),
];

const DELIM_LABEL: Record<Delimiter, string> = {
  ',': 'Comma',
  ';': 'Semicolon',
  '\t': 'Tab',
  '|': 'Pipe',
};

interface Loaded {
  fileName: string;
  text: string;
  json: string[][] | null;
}

/**
 * Import a CSV/JSON file as a local dataset. Everything happens in this tab: the file is read
 * with the File API, parsed in memory and stored in IndexedDB. Nothing is uploaded.
 */
export function CsvImportDialog({
  initialFile,
  onClose,
  onImported,
}: {
  initialFile?: File;
  onClose(): void;
  onImported(id: string): void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const [delimiter, setDelimiter] = useState<Delimiter>(',');
  const [hasHeader, setHasHeader] = useState(true);
  const [decimalSel, setDecimalSel] = useState<'auto' | DecimalMark>('auto');
  const [unit, setUnit] = useState<TimeUnit>('auto');
  const [zone, setZone] = useState('utc');
  const [mapping, setMapping] = useState<Mapping>({
    time: null,
    open: null,
    high: null,
    low: null,
    close: null,
    volume: null,
  });
  const [name, setName] = useState('');
  const [joinDate, setJoinDate] = useState(true);

  const rows = useMemo(() => {
    if (!loaded) return [];
    return loaded.json ?? parseDelimited(loaded.text, delimiter);
  }, [loaded, delimiter]);
  const columns = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const header = hasHeader ? (rows[0] ?? null) : null;

  const readFile = async (file: File) => {
    setError(null);
    if (file.size > CSV_MAX_FILE_BYTES) {
      setError(
        `This file is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${CSV_MAX_FILE_BYTES / 1048576} MB; split the file or trim it to the range you need.`,
      );
      return;
    }
    setBusy(true);
    try {
      const text = stripBom(await file.text());
      const isJson = /\.json$/i.test(file.name) || /^\s*[[{]/.test(text);
      const json = isJson ? jsonToTable(text) : null;
      if (isJson && !json) {
        setError('This JSON file is not a list of candles (array of arrays or array of objects).');
        return;
      }
      const delim = json ? ',' : detectDelimiter(text);
      const table = json ?? parseDelimited(text, delim);
      if (table.length < 2) {
        setError('The file has fewer than two rows, so there is nothing to import.');
        return;
      }
      const head = detectHeader(table);
      setDelimiter(delim);
      setHasHeader(head);
      setMapping(
        guessMapping(
          head ? (table[0] ?? null) : null,
          table.reduce((n, r) => Math.max(n, r.length), 0),
        ),
      );
      setName(sanitizeDatasetName(file.name));
      setDecimalSel('auto');
      setUnit('auto');
      setLoaded({ fileName: file.name, text, json });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the file');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialFile) void readFile(initialFile);
  }, [initialFile]);

  // Re-guess the mapping when the user toggles the header or changes the delimiter.
  const remap = (head: boolean, table: string[][]) =>
    setMapping(
      guessMapping(
        head ? (table[0] ?? null) : null,
        table.reduce((n, r) => Math.max(n, r.length), 0),
      ),
    );

  const body = useMemo(() => rows.slice(hasHeader ? 1 : 0), [rows, hasHeader]);
  const decimal: DecimalMark = useMemo(() => {
    if (decimalSel !== 'auto') return decimalSel;
    const cells: string[] = [];
    for (const f of ['open', 'high', 'low', 'close'] as const) {
      const c = mapping[f];
      if (c !== null) for (const r of body.slice(0, 200)) cells.push(r[c] ?? '');
    }
    return detectDecimal(cells);
  }, [decimalSel, mapping, body]);

  const result = useMemo(() => {
    if (!loaded || !mappingComplete(mapping)) return null;
    const timeCol = mapping.time!;
    const sample = body.slice(0, 500).map((r) => r[timeCol] ?? '');
    return buildCandles(rows, {
      mapping,
      hasHeader,
      decimal,
      joinDateTime: joinDate,
      time: {
        unit,
        zone: ZONES.find((z) => z.value === zone)?.spec ?? { kind: 'utc' },
        dateOrder: detectDateOrder(sample),
      },
    });
  }, [loaded, mapping, rows, hasHeader, decimal, joinDate, unit, zone, body]);

  const detected = useMemo(() => (result ? detectTimeframe(result.candles) : null), [result]);
  const finalName = name.trim();
  const nameOk = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,59}$/.test(finalName);
  const capMessage = result && nameOk ? checkCsvCaps(finalName, result.candles.length) : null;
  const replacing = nameOk && !!getCsvMeta(finalName);
  const canImport =
    !!result && result.candles.length > 0 && !!detected && nameOk && !capMessage && !busy;

  const confirm = async () => {
    if (!result || !detected) return;
    setBusy(true);
    setError(null);
    try {
      await saveCsv({
        name: finalName,
        candles: result.candles,
        intervalMs: TIMEFRAME_MS[detected.timeframe],
        timeframe: detected.timeframe,
        hasVolume: result.hasVolume,
      });
      onImported(makeSymbolId('csv', finalName));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files[0];
    if (f) void readFile(f);
  };

  const colLabel = (i: number) => `Column ${i + 1}${header?.[i] ? `: ${header[i]}` : ''}`;
  const fmtDate = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16);

  return (
    <Modal
      title="Import data (CSV / JSON)"
      onClose={onClose}
      width={620}
      footer={
        <>
          <span className="csv-privacy muted">Stays in this browser. Nothing is uploaded.</span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="csv-confirm"
            disabled={!canImport}
            onClick={() => void confirm()}
          >
            {replacing ? 'Replace dataset' : 'Import'}
          </button>
        </>
      }
    >
      <div
        className={`csv-dropzone${drag ? ' over' : ''}${loaded ? ' compact' : ''}`}
        data-testid="csv-dropzone"
        role="button"
        tabIndex={0}
        aria-label="Drop a CSV or JSON file here, or press Enter to choose one"
        onClick={() => fileInput.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        {loaded ? (
          <span>
            <b>{loaded.fileName}</b> · click or drop to choose another file
          </span>
        ) : (
          <span>
            Drop a <b>.csv</b>, <b>.tsv</b>, <b>.txt</b> or <b>.json</b> file here, or click to
            choose
          </span>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".csv,.tsv,.txt,.json,text/csv,application/json"
          hidden
          data-testid="csv-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void readFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {error && (
        <p className="csv-error" role="alert" data-testid="csv-error">
          {error}
        </p>
      )}

      {loaded && (
        <div className="csv-form">
          <div className="csv-row">
            <label className="csv-field">
              <span>Dataset name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="csv-name"
                aria-invalid={!nameOk}
                maxLength={60}
              />
            </label>
            {!loaded.json && (
              <label className="csv-field">
                <span>Delimiter</span>
                <select
                  value={delimiter}
                  data-testid="csv-delimiter"
                  onChange={(e) => {
                    const d = e.target.value as Delimiter;
                    setDelimiter(d);
                    remap(hasHeader, parseDelimited(loaded.text, d));
                  }}
                >
                  {Object.entries(DELIM_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="csv-check">
              <input
                type="checkbox"
                checked={hasHeader}
                data-testid="csv-header"
                onChange={(e) => {
                  setHasHeader(e.target.checked);
                  remap(e.target.checked, rows);
                }}
              />
              First row is a header
            </label>
          </div>

          <div className="csv-map">
            {FIELDS.map((f) => (
              <label className="csv-field" key={f}>
                <span>{FIELD_LABEL[f]}</span>
                <select
                  value={mapping[f] ?? ''}
                  data-testid={`csv-mapping-${f}`}
                  onChange={(e) =>
                    setMapping({
                      ...mapping,
                      [f]: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="">{f === 'volume' ? 'None (volume 0)' : 'Choose column'}</option>
                  {Array.from({ length: columns }, (_, i) => (
                    <option key={i} value={i}>
                      {colLabel(i)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="csv-row">
            <label className="csv-field">
              <span>Time unit (numbers)</span>
              <select
                value={unit}
                data-testid="csv-unit"
                onChange={(e) => setUnit(e.target.value as TimeUnit)}
              >
                <option value="auto">Auto-detect</option>
                <option value="s">Seconds</option>
                <option value="ms">Milliseconds</option>
              </select>
            </label>
            <label className="csv-field">
              <span>Time zone (dates without one)</span>
              <select
                value={zone}
                data-testid="csv-timezone"
                onChange={(e) => setZone(e.target.value)}
              >
                {ZONES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="csv-field">
              <span>Decimal mark</span>
              <select
                value={decimalSel}
                data-testid="csv-decimal"
                onChange={(e) => setDecimalSel(e.target.value as 'auto' | DecimalMark)}
              >
                <option value="auto">Auto ({decimal === ',' ? 'comma' : 'dot'})</option>
                <option value=".">Dot (1234.5)</option>
                <option value=",">Comma (1234,5)</option>
              </select>
            </label>
            <label className="csv-check">
              <input
                type="checkbox"
                checked={joinDate}
                onChange={(e) => setJoinDate(e.target.checked)}
              />
              Join separate date + time columns
            </label>
          </div>

          <div className="csv-preview" data-testid="csv-preview">
            <table>
              <tbody>
                {rows.slice(0, hasHeader ? 5 : 4).map((r, i) => (
                  <tr key={i} className={hasHeader && i === 0 ? 'head' : ''}>
                    {Array.from({ length: Math.min(columns, 8) }, (_, c) => (
                      <td key={c}>{r[c] ?? ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="csv-summary" data-testid="csv-summary" aria-live="polite">
            {!mappingComplete(mapping) && (
              <p className="csv-warn">Choose the Time, Open, High, Low and Close columns.</p>
            )}
            {result && (
              <>
                <p>
                  <b>{result.candles.length.toLocaleString('en-US')}</b> bars
                  {result.candles.length > 0 && (
                    <>
                      {' '}
                      from {fmtDate(result.candles[0]!.time)} to{' '}
                      {fmtDate(result.candles[result.candles.length - 1]!.time)}
                    </>
                  )}
                  {detected && (
                    <>
                      {' '}
                      · timeframe <b data-testid="csv-detected-tf">{TF_LONG[detected.timeframe]}</b>
                      {!detected.exact && ' (nearest, bars are irregular)'}
                    </>
                  )}
                </p>
                {result.unsorted && (
                  <p className="csv-note">Rows were not in time order and were sorted.</p>
                )}
                {result.duplicates > 0 && (
                  <p className="csv-note">
                    {result.duplicates} duplicate timestamps removed (last one kept).
                  </p>
                )}
                {result.repaired > 0 && (
                  <p className="csv-note">
                    {result.repaired} rows had high/low outside the candle and were corrected.
                  </p>
                )}
                {!result.hasVolume && (
                  <p className="csv-note">No volume data: volume is shown as 0.</p>
                )}
                {result.skipped > 0 && (
                  <p className="csv-warn">
                    {result.skipped} rows skipped:{' '}
                    {result.issues.map((i) => `line ${i.line} (${i.reason})`).join('; ')}
                    {result.skipped > result.issues.length ? '; ...' : ''}
                  </p>
                )}
                {result.candles.length === 0 && (
                  <p className="csv-warn">
                    No valid rows. Check the column mapping, decimal mark and time unit.
                  </p>
                )}
              </>
            )}
            {!nameOk && (
              <p className="csv-warn">
                Name: use letters, digits, spaces, dot, dash or underscore.
              </p>
            )}
            {replacing && (
              <p className="csv-note">A dataset named "{finalName}" exists and will be replaced.</p>
            )}
            {capMessage && (
              <p className="csv-warn" data-testid="csv-cap">
                {capMessage}
              </p>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
