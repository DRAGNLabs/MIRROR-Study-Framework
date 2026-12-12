import { API_BASE } from "../config.js";

export async function allUsers() {
  const response = await fetch(`${API_BASE}/users/all`);

  if (!response.ok) {
    throw new Error("Error getting all users");
  }

  return response.json();
}

// creates new user in user table (logs them in)
export async function loginUser(userName, roomCode) {
  const response = await fetch(`${API_BASE}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({userName, roomCode })
  });
  
  if (!response.ok) {
    if (response.status === 409) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.message || 'That name is already taken in this room.');
    }
    throw new Error('Login failed');
  }

  return response.json();
}

// gets user with specified userId
export async function getUser(userId) {
  const response = await fetch(`${API_BASE}/users/${userId}`);
  if (!response.ok) throw new Error("Can't get user.");

  return response.json();
}

// get userRole with specified userId
export async function getUserRole(userId) {
  const response = await fetch(`${API_BASE}/users/${userId}/getRole`);
  if (!response.ok) throw new Error("Can't get user.");

  return response.json();
}

export async function setRole(userId, role) {
  const response = await fetch(`${API_BASE}/users/${userId}/role`, {
    method: "PATCH",
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }) 
  });
  if(!response.ok) throw new Error("Failed to update role.");
  return response.json();
}

export async function getCreatedUser(userName, roomCode) {
  const response = await fetch(`${API_BASE}/users/${userName}/${roomCode}`);
  if(!response.ok) throw new Error("Failed to fetch user.");

  return response.json();
}

export async function deleteUser(userId) {
  const response = await fetch(`${API_BASE}/users/delete/${userId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" }
  });

  if (!response.ok) {
    throw new Error(`Error deleting user ${userId}`);
  }

  return response.json();
}

