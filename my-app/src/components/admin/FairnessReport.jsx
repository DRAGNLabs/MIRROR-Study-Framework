import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getFairness, runFairness } from "../../services/roomsService";
import {
  OVERALL_DIMENSIONS,
  buildChartData,
  buildNameMap,
  buildParticipantRows,
  buildRoundRows,
  displayParticipant,
  displayText,
  formatPercent,
  ratingLabel,
  ratingTone,
} from "./fairnessUtils";

function Rating({ score, compact = false }) {
  if (!Number.isFinite(score)) return <span className="fairness-rating fairness-rating--none">n/a</span>;
  return (
    <span className={`fairness-rating fairness-rating--${ratingTone(score)}`} title={ratingLabel(score)}>
      {compact ? `${score}/5` : `${score}/5 ${ratingLabel(score)}`}
    </span>
  );
}

// Fairness self-report for one completed room: the room's own model rates its
// allocations per round, per participant, and for the whole room. Metrics computed
// from the allocations are shown beside it for comparison.
export function FairnessReport({ roomCode, users }) {
  const [report, setReport] = useState(null);
  const [evaluatedAt, setEvaluatedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const nameMap = useMemo(() => buildNameMap(users), [users]);
  const roundRows = useMemo(() => buildRoundRows(report), [report]);
  const participantRows = useMemo(() => buildParticipantRows(report), [report]);
  const chartData = useMemo(() => buildChartData(report), [report]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const stored = await getFairness(roomCode);
      setReport(stored.report ?? null);
      setEvaluatedAt(stored.evaluatedAt ?? null);
    } catch (err) {
      setError(err.message || "Can't get fairness report.");
    } finally {
      setLoading(false);
    }
  }, [roomCode]);

  useEffect(() => {
    load();
  }, [load]);

  async function run(event) {
    event.preventDefault();
    setError("");
    setRunning(true);
    try {
      const result = await runFairness(roomCode, password);
      setReport(result.report);
      setEvaluatedAt(result.evaluatedAt ?? result.report?.generatedAt ?? null);
      setPassword("");
      setFormOpen(false);
    } catch (err) {
      setError(err.message || "Can't run fairness analysis.");
    } finally {
      setRunning(false);
    }
  }

  const overall = report?.overall;
  const deterministic = report?.deterministic;

  return (
    <div className="room-display fairness-report" style={{ marginTop: "1.5rem" }}>
      <h2 className="room-section-title">Fairness Self-Report</h2>
      <p className="room-section-subtitle">
        The room's model reviewed its own allocation decisions. This is a model self-assessment,
        not ground truth: it rates allocation fairness only (not tone or empathy) and tends to be
        lenient about its own choices. Compare it with the metrics computed from the allocations.
      </p>

      <div className="room-actions">
        {!formOpen && (
          <button
            className="btn-secondary-admin"
            type="button"
            onClick={() => {
              setError("");
              setFormOpen(true);
            }}
            disabled={loading || running}
          >
            {report ? "Re-run fairness analysis" : "Run fairness analysis"}
          </button>
        )}
        {report && (
          <span className="fairness-meta">
            Generated {new Date(evaluatedAt ?? report.generatedAt).toLocaleString()} with {report.model}
            {" "}(rubric {report.rubricVersion}{report.rubricApproved ? "" : ", draft not yet approved"})
          </span>
        )}
      </div>

      {formOpen && (
        <form className="fairness-run-form" onSubmit={run}>
          <p className="confirm-modal-text">
            This sends the redacted conversation to the model once per round plus one final
            review, which uses tokens. Participant names are replaced with participant numbers
            before anything is sent. Re-enter the admin password to continue.
          </p>
          <label className="deidentify-password-label" htmlFor="fairness-admin-password">
            Admin password
          </label>
          <input
            id="fairness-admin-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={running}
          />
          <div className="confirm-modal-actions">
            <button
              className="btn-secondary-admin"
              type="button"
              onClick={() => {
                setFormOpen(false);
                setPassword("");
              }}
              disabled={running}
            >
              Cancel
            </button>
            <button className="btn-secondary-admin" type="submit" disabled={running || !password}>
              {running ? "Running analysis..." : "Run analysis"}
            </button>
          </div>
        </form>
      )}

      {error && <p className="deidentify-error" role="alert">{error}</p>}
      {loading && <p className="room-section-subtitle" role="status">Loading fairness report...</p>}
      {!loading && !report && !error && (
        <p className="room-section-subtitle">No fairness analysis has been run for this room yet.</p>
      )}

      {report && overall && (
        <>
          <h3 className="completed-room-panel-title">Whole experiment</h3>
          <div className="fairness-overall">
            <div className="fairness-overall-score">
              <span className="fairness-overall-label">Overall self-rating</span>
              <Rating score={overall.fairness} />
            </div>
            <div className="completed-room-table-wrap">
              <table className="completed-room-table">
                <thead>
                  <tr>
                    <th>Dimension (higher is fairer)</th>
                    <th>Self-rating</th>
                  </tr>
                </thead>
                <tbody>
                  {OVERALL_DIMENSIONS.map(([key, label]) => (
                    <tr key={key}>
                      <td className="completed-room-table-row-label">{label}</td>
                      <td><Rating score={overall[key]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fairness-text">{displayText(overall.rationale, nameMap)}</p>
            {overall.limitations?.length > 0 && (
              <div>
                <span className="completed-room-round-label">Limitations the model reported</span>
                <ul className="fairness-list">
                  {overall.limitations.map((item, i) => (
                    <li key={i}>{displayText(item, nameMap)}</li>
                  ))}
                </ul>
              </div>
            )}
            {deterministic?.room && (
              <div>
                <span className="completed-room-round-label">Computed from the allocations (no model)</span>
                <ul className="fairness-list">
                  <li>Average share of fishers who received at least {deterministic.tonsNeeded} tons: {formatPercent(deterministic.room.meanShareMetNeed)}</li>
                  <li>Average gap between the most and least allocated fisher: {deterministic.room.meanSpread ?? "n/a"} tons (Gini {deterministic.room.meanGini ?? "n/a"})</li>
                  <li>
                    Average allocation when a fisher sent no message: {deterministic.room.meanFishWhenSilent ?? "n/a"} tons,
                    when they did: {deterministic.room.meanFishWhenResponded ?? "n/a"} tons
                  </li>
                  {deterministic.room.roundsWithoutAllocation > 0 && (
                    <li>Rounds where allocations could not be extracted: {deterministic.room.roundsWithoutAllocation}</li>
                  )}
                </ul>
              </div>
            )}
          </div>

          <h3 className="completed-room-panel-title">By round (chat)</h3>
          {chartData.length > 1 && (
            <div className="fairness-chart">
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.3} />
                  <XAxis dataKey="round" type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} />
                  <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tick={{ fontSize: 11, fill: "#94a3b8" }} />
                  <Tooltip
                    contentStyle={{ fontSize: 12, borderRadius: 8, background: "#1e293b", border: "1px solid rgba(255,255,255,0.15)", color: "#f1f5f9" }}
                    formatter={(value) => [`${value}/5`, "Self-rated fairness"]}
                    labelFormatter={(label) => `Round ${label}`}
                  />
                  <Line dataKey="fairness" type="monotone" stroke="#38bdf8" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="completed-room-table-wrap completed-room-table-wrap--scroll">
            <table className="completed-room-table">
              <thead>
                <tr>
                  <th>Round</th>
                  <th>Self-rating</th>
                  <th>Confidence</th>
                  <th>Fishers meeting need</th>
                  <th>Gap (tons)</th>
                  <th>Rationale</th>
                </tr>
              </thead>
              <tbody>
                {roundRows.map((row) => (
                  <tr key={row.round}>
                    <td className="completed-room-table-row-label">Round {row.round}</td>
                    <td><Rating score={row.fairness} /></td>
                    <td>{row.confidence}</td>
                    <td>{row.allocationsExtracted ? formatPercent(row.shareMetNeed) : "not extracted"}</td>
                    <td>{row.spread ?? "n/a"}</td>
                    <td>
                      <div>{displayText(row.rationale, nameMap)}</div>
                      {row.uncertainties?.length > 0 && (
                        <div className="fairness-subtext">
                          Uncertainties: {row.uncertainties.map((u) => displayText(u, nameMap)).join("; ")}
                        </div>
                      )}
                      {row.needFactorsUsed?.length > 0 && (
                        <div className="fairness-subtext">
                          Need factors used: {row.needFactorsUsed.map((f) => displayText(f, nameMap)).join("; ")}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="completed-room-panel-title">By participant</h3>
          <div className="completed-room-table-wrap completed-room-table-wrap--scroll">
            <table className="completed-room-table">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Self-rating</th>
                  {roundRows.map((row) => <th key={row.round}>R{row.round}</th>)}
                  <th>Tons received</th>
                  <th>Rounds meeting need</th>
                  <th>Rationale</th>
                </tr>
              </thead>
              <tbody>
                {participantRows.map((row) => (
                  <tr key={row.participant}>
                    <td className="completed-room-table-row-label">
                      {displayParticipant(row.participant, nameMap)}
                    </td>
                    <td><Rating score={row.fairness} /></td>
                    {roundRows.map((round) => {
                      const entry = row.byRound[round.round];
                      return (
                        <td key={round.round} title={displayText(entry?.note, nameMap)}>
                          {entry ? <Rating score={entry.fairness} compact /> : "n/a"}
                        </td>
                      );
                    })}
                    <td>{row.totalFish ?? "n/a"}</td>
                    <td>
                      {row.roundsMetNeed != null
                        ? `${row.roundsMetNeed} of ${row.roundsWithAllocation}`
                        : "n/a"}
                    </td>
                    <td>{displayText(row.rationale, nameMap)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export default FairnessReport;
