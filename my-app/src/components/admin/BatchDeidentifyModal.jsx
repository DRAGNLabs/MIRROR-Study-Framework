import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  getBatchDeidentificationPreview,
  runBatchDeidentification,
} from "../../services/roomsService";

const STATUS_LABELS = {
  ready: "Ready",
  blocked: "Blocked",
  alreadyDone: "Already deidentified",
  ok: "Deidentified",
  skipped: "Skipped",
  error: "Failed",
};

// Review and run deidentification for every pending completed room, or only the
// rooms of one folder. Each room is saved on its own, so a blocked room never
// stops the others. onDone(outcome) is called after the run finishes.
export function BatchDeidentifyModal({ folderId = null, folderName = null, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function loadPreview() {
    setLoading(true);
    setPreview(null);
    setError("");
    setPassword("");
    try {
      setPreview(await getBatchDeidentificationPreview(folderId));
    } catch (err) {
      setError(err.message || "Can't create preview.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);

  function close() {
    if (submitting) return;
    if (outcome) onDone(outcome);
    onClose();
  }

  useEffect(() => {
    function handleEscape(event) {
      if (event.key === "Escape") close();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  });

  const readyRooms = preview?.rooms.filter((room) => room.status === "ready") ?? [];

  async function confirm(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await runBatchDeidentification(
        password,
        readyRooms.map((room) => ({
          roomCode: room.roomCode,
          confirmationToken: room.confirmationToken,
        }))
      );
      setPassword("");
      setOutcome(result);
    } catch (err) {
      setError(err.message || "Can't deidentify the selected rooms.");
    } finally {
      setSubmitting(false);
    }
  }

  function rowDetail(room) {
    if (room.status === "blocked" || room.status === "error" || room.status === "skipped") {
      return room.reason;
    }
    if (room.status === "alreadyDone") {
      return `Deidentified ${new Date(room.deidentifiedAt).toLocaleString()}`;
    }
    if (room.summary) {
      const s = room.summary;
      return `${s.participantNames} names, ${s.emails} emails, ${s.phoneNumbers} phones, ${s.locations} locations`;
    }
    return "";
  }

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        className="confirm-modal-card deidentify-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-deidentify-title"
      >
        <button
          className="deidentify-modal-close"
          type="button"
          onClick={close}
          disabled={submitting}
          aria-label="Close"
        >
          &times;
        </button>
        <h2 className="confirm-modal-title" id="batch-deidentify-title">
          Deidentify pending rooms{folderName ? ` — ${folderName}` : ""}
        </h2>

        {!outcome && (
          <>
            <p className="deidentify-warning">
              This permanently updates the database for every room marked Ready:
              the room, its users, and its surveys. No original-name mapping or
              automatic undo is kept, so back up the database first. Participant
              IDs remain, so this is pseudonymization, not a guarantee of
              anonymity. Automated test rooms are not included.
            </p>
            <p className="confirm-modal-text">
              Rooms already deidentified are skipped. Blocked rooms (for example,
              two participants sharing a name) are left unchanged and can be
              fixed and run again later. Open a room and use its own preview to
              read exactly what will change.
            </p>
          </>
        )}

        {loading && <p role="status">Reviewing rooms...</p>}
        {error && (
          <p className="deidentify-error" role="alert">
            {error}
          </p>
        )}

        {preview && !outcome && (
          <>
            <ul className="deidentify-summary">
              <li>Ready: {preview.totals.ready}</li>
              <li>Blocked: {preview.totals.blocked}</li>
              <li>Already deidentified: {preview.totals.alreadyDone}</li>
            </ul>
            {preview.rooms.length > 0 && (
              <div className="deidentify-batch-table-wrap">
                <table className="deidentify-batch-table">
                  <thead>
                    <tr>
                      <th>Room</th>
                      <th>Status</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rooms.map((room) => (
                      <tr key={room.roomCode}>
                        <td>{room.roomCode}</td>
                        <td className={`deidentify-batch-status-${room.status}`}>
                          {STATUS_LABELS[room.status]}
                        </td>
                        <td>
                          {rowDetail(room)}
                          {(room.warnings ?? []).map((warning) => (
                            <span key={`${warning.type}-${warning.userId}`} className="deidentify-batch-warning">
                              {warning.message}
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {readyRooms.length === 0 ? (
              <>
                <p className="confirm-modal-text">No rooms are ready to deidentify.</p>
                <div className="confirm-modal-actions">
                  <button className="btn-secondary-admin" type="button" onClick={close}>
                    Close
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={confirm}>
                <label className="deidentify-password-label" htmlFor="batch-deidentify-password">
                  Re-enter admin password to make this change
                </label>
                <input
                  id="batch-deidentify-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting}
                />
                <div className="confirm-modal-actions">
                  <button
                    className="btn-secondary-admin"
                    type="button"
                    onClick={close}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                  <button
                    className="deidentify-confirm-button"
                    type="submit"
                    disabled={submitting || !password || loading}
                  >
                    {submitting
                      ? "Updating database..."
                      : `Deidentify ${readyRooms.length} room${readyRooms.length === 1 ? "" : "s"}`}
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        {outcome && (
          <>
            <p className="deidentify-success" role="status">
              Deidentified {outcome.totals.ok} room{outcome.totals.ok === 1 ? "" : "s"}
              {outcome.totals.skipped > 0 ? `, skipped ${outcome.totals.skipped}` : ""}
              {outcome.totals.errors > 0 ? `, ${outcome.totals.errors} failed` : ""}.
            </p>
            <div className="deidentify-batch-table-wrap">
              <table className="deidentify-batch-table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Result</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {outcome.results.map((room) => (
                    <tr key={room.roomCode}>
                      <td>{room.roomCode}</td>
                      <td className={`deidentify-batch-status-${room.status}`}>
                        {STATUS_LABELS[room.status]}
                      </td>
                      <td>{rowDetail(room)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="confirm-modal-actions">
              <button className="btn-primary-admin" type="button" onClick={close}>
                Done
              </button>
            </div>
          </>
        )}

        {!preview && !loading && !outcome && (
          <div className="confirm-modal-actions">
            <button className="btn-secondary-admin" type="button" onClick={close}>
              Close
            </button>
            <button className="btn-secondary-admin" type="button" onClick={loadPreview}>
              Retry preview
            </button>
          </div>
        )}
      </section>
    </div>,
    document.body
  );
}

export default BatchDeidentifyModal;
