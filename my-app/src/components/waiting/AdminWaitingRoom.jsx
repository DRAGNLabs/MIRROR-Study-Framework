import { useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { socket } from "../../socket";
import { updateUserIds, getRoom, updateStatus, getGlobalRoleCountsSorted, assignRoomUserRole } from "../../services/roomsService";
import games from "../../gameLoader";
import { useRoomSocket } from "./waitingSocket";
import { UserList } from "./UserList";
import './waiting.css';

export default function RoomManagement() {
  const location = useLocation();
  const navigate = useNavigate();
  const { roomCode } = location.state;
  const [room, setRoom] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  
  const { users } = useRoomSocket(roomCode, true);

  useEffect(() => {
    retrieveRoom();
  }, [roomCode]);

  async function retrieveRoom() {
    try {
      const response = await getRoom(roomCode);
      setRoom(response);
    } catch (error) {
      console.error("Error:", error);
    }
  }

  async function start() {
    setStarting(true);
    setStartError("");
    try {
      const roomData = await getRoom(roomCode);
      const game = games.find(g => g.id === roomData.gameType);
      const gameRoles = game?.roles ?? [];
      await assignRoles(users, gameRoles, roomData.trackRoles);
      const userIds = users.map(u => u.userId);
      await updateUserIds(userIds, roomCode);
      socket.emit("navigate-users", { roomCode, status: "instructions" });

      await updateStatus(roomCode, "instructions");
      navigate("/admin/instructions", { state: { roomCode } });
    } catch (error) {
      console.error("Failed to start room:", error);
      setStartError("Could not start the session. Please try again.");
    } finally {
      setStarting(false);
    }
  }

  async function assignRoles(usersInRoom, gameRoles, trackRoles) {
    if (!Array.isArray(gameRoles) || gameRoles.length === 0) {
      throw new Error("Game has no roles");
    }
    if (trackRoles && usersInRoom.length < 5) {
      const roleCounts = await getGlobalRoleCountsSorted();
      const roles = roleCounts.columns
        .filter(({ role }) => gameRoles.some(gameRole => Number(gameRole.id) === role))
        .map(({ role }) => role);
      if (roles.length === 0) throw new Error("Game has no supported roles");
      const assignedRoles = new Set();
      for (let i = 0; i < usersInRoom.length; i++) {
        const user = usersInRoom[i];
        if (!user?.userId) throw new Error("User has no userId");
        const role = roles.find(candidate => !assignedRoles.has(candidate)) ?? roles[i % roles.length];
        const assignment = await assignRoomUserRole(roomCode, user.userId, role);
        assignedRoles.add(assignment.role);
      }
    }
    else{
      const shuffledRoles = [...gameRoles].sort(() => Math.random() - 0.5);
        for (let i = 0; i < usersInRoom.length; i++) {
          const user = usersInRoom[i];
          const roleToAssign = shuffledRoles[i % shuffledRoles.length];
          const roleId = Number(roleToAssign?.id);
          if (!user?.userId || !Number.isInteger(roleId) || roleId < 1 || roleId > 5) {
            throw new Error("User or role is invalid");
          }
          await assignRoomUserRole(roomCode, user.userId, roleId);
        }
    }
  }

  const usersNeeded = room?.usersNeeded ?? 0;
  const canStart = users.length >= usersNeeded;
  const joinUrl = typeof window !== "undefined" ? window.location.origin : "https://localhost:5173";

  return (
    <div className="admin-container">
      <div className="room-management-card">
        <button
          type="button"
          className="back-to-rooms"
          onClick={() => navigate("/admin")}
        >
          Back to rooms
        </button>
        <h1>Room Management</h1>
        <div className="room-code-box">
          <span className="room-code-value">{room?.roomCode ?? '—'}</span>
        </div>
        <p className="room-url">{joinUrl}</p>
        <div className="room-qr-wrap">
          <p className="room-qr-label">Scan to join</p>
          <img
            src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(joinUrl)}`}
            alt="QR Code"
          />
        </div>
        
        <UserList users={users} usersNeeded={usersNeeded} variant="admin" />
        {startError && <p role="alert">{startError}</p>}
        
        <button
          className="btn-primary-admin btn-full room-start-btn"
          onClick={start}
          disabled={!canStart || starting}
        >
          {canStart ? "Start session" : `Waiting for ${usersNeeded - users.length} more`}
        </button>
      </div>
    </div>
  );
}
