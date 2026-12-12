import { API_BASE } from "../config.js";

// creates new room in rooms table
export async function sendRoom(roomCode, gameType, numRounds, usersNeeded, modelType, isTest=false, folderId=null, testScript=null){
  const res = await fetch(`${API_BASE}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomCode: Number(roomCode),
      gameType: Number(gameType),
      numRounds: Number(numRounds),
      usersNeeded: Number(usersNeeded),
      ...(modelType ? { modelType } : {}),
      isTest: !!isTest,
      folderId: folderId ?? null,
      testScript: testScript || null
    }), //do we need the Number() function, idk
  })
  if(!res.ok) throw new Error("Error creating room.");

  return res.json();
}


// automated test scripts (fixed bot messages, e.g. from a pilot study): [{id, title, gameId, userCount, rounds}]
export async function getTestScripts() {
  const response = await fetch(`${API_BASE}/rooms/testScripts`);
  if (!response.ok) throw new Error("Can't get test scripts.");
  return response.json();
}

// get room with specified roomCode
export async function getRoom(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}`);

  if (!response.ok) {
    throw new Error("Can't get room.");
  }
  
  return response.json();
}

// gets the practice setting for a room
export async function getRoomPractice(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/practice`);
  if (!response.ok) {
    throw new Error(`Can't get practice setting for room ${roomCode}.`);
  }

  return response.json();
}

// updates the practice setting for a room
export async function updateRoomPractice(practice, roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/practice`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ practice })
  });
  if (!response.ok) {
    throw new Error(`Can't update practice setting for room ${roomCode}.`);
  }

  return response.json();
}

// updates started when admin clicks start room
export async function roomStarted(roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/started`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }
    })
    if (!response.ok) throw new Error(`Error updating started in room ${roomCode}`);
    return response.json();
}

// updates userIds when admin directs users to interactions page
export async function updateUserIds(userIds, roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/userIds`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userIds })
    })
    if (!response.ok) throw new Error(`Error updating userIds in room ${roomCode}`);
    return response.json();
}

// updates llmInstructions when LLM sends the instructions each round
export async function updateLlmInstructions(llmInstructions, roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/llmInstructions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ llmInstructions })
    })
    if (!response.ok) throw new Error(`Error updating llmInstructions in room ${roomCode}`);
    return response.json();
}

// updates userMessages when users send their messages each round
export async function updateUserMessages(userMessages, roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/userMessages`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userMessages })
    })
    if (!response.ok) throw new Error(`Error updating userMessages in room ${roomCode}`);
    return response.json();
}

// updates llmResponse when LLM sends the response each round
export async function updateLlmResponse(llmResponse, roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/llmResponse`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ llmResponse })
    })
    if (!response.ok) throw new Error(`Error updating llmResponse in room ${roomCode}`);
    return response.json();
}

// updates that room is completed when admin sends users to survey page
export async function roomCompleted(roomCode) {
    const response = await fetch(`${API_BASE}/rooms/${roomCode}/completed`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
    })
    if (!response.ok) throw new Error(`Error updating start and userIds in room ${roomCode}`);
    return response.json();
}

// gets all completed rooms 
export async function completedRooms() {
  const response = await fetch(`${API_BASE}/rooms/isCompleted`);
  if (!response.ok) throw new Error("Can't get completed rooms.");
  return response.json();
}

// checks if roomCode is valid when creating new room
export async function validRoomCode(roomCode){
  const response = await fetch(`${API_BASE}/rooms/valid`,{
    method: 'POST', 
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode })
  })
  if(!response.ok) throw new Error("Error validating room.");
  return response.json();
}

// closes/deletes a room with a specified roomCode
export async function closeARoom(roomCode){
  const response = await fetch(`${API_BASE}/rooms/delete/${roomCode}`, {
    method: "DELETE"
  });
  if (!response.ok) throw new Error("Error fetching the surveys from the database.");
  return response.json();
}

// moves a room into a folder (null removes it from its folder)
export async function setRoomFolder(roomCode, folderId) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/folder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderId: folderId ?? null })
  });
  if (!response.ok) throw new Error("Error moving room to folder");
  return response.json();
}

//makes a room complete to move it from "rooms" tab to "completed"
export async function markCompleted(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/complete/${roomCode}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" }
  });

  if (!response.ok) {
    throw new Error("Error marking room as completed");
  }

  return response.json();
}

//makes a room incomplete to move it from "completed" tab to "rooms"
export async function markNotCompleted(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/incomplete/${roomCode}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" }
  });

  if (!response.ok) {
    throw new Error("Error marking room as completed");
  }

  return response.json();
}


// gets all rooms in rooms table
export async function getCreatedRooms(){
  const response = await fetch(`${API_BASE}/rooms`);
  if (!response.ok) throw new Error("Error fetching the rooms from the database.");
  return response.json();
}

// gets rooms that are not set as completed to put on admin page
export async function getOpenRooms() {
    const response = await fetch(`${API_BASE}/rooms/nonCompleted`);
    if(!response.ok) throw new Error("Error fetching non completed rooms from the database");
    return response.json();
}

// check that user can log into room
export async function loginRoom(roomCode){
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/login`,{
    method: 'GET', 
    headers: { 'Content-Type': 'application/json' }
  })
  if(!response.ok) throw new Error("Error validating room.");
  return response.json();
}

// getting all user objects that are in a room
export async function getUsersInRoom(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/users`, {
    method: "GET",
    headers: { 'Content-Type': 'application/json' }
  })
  if(!response.ok) throw new Error("Error getting users in room");
  return response.json();
}

export async function updateStatus(roomCode, status) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/status`, {
    method: "PATCH",
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  })
  if(!response.ok) throw new Error("Error updating status");
  return response.json();
}

//gets the list of available models to populate scrollbar
export async function getModels() {
  const response = await fetch(`${API_BASE}/rooms/models`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' }
  });

  if (!response.ok) throw new Error("Error getting models");
  console.log("here")
  // console.log(response)
  return response.json();
}

// downloads a labeled preview JSON for a completed room
export async function exportCompletedRoom(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/export`);
  if (!response.ok) {
    let message = "Can't export room.";
    try {
      const body = await response.json();
      if (body?.error || body?.message) message = body.error || body.message;
    } catch {
      // The error body was not JSON.
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `room-${roomCode}-preview.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function readErrorMessage(response, fallback) {
  try {
    const body = await response.json();
    return body?.error || body?.message || fallback;
  } catch {
    return fallback;
  }
}

export async function getDeidentificationPreview(roomCode) {
  const response = await fetch(
    `${API_BASE}/rooms/${roomCode}/deidentification-preview`
  );
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Can't create deidentification preview.")
    );
  }
  return response.json();
}

export async function deidentifyCompletedRoom(roomCode, password, confirmationToken) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/deidentify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password, confirmationToken }),
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Can't deidentify completed room.")
    );
  }
  return response.json();
}

// Reviews every pending completed room (or one folder) without changing anything.
export async function getBatchDeidentificationPreview(folderId = null) {
  const response = await fetch(`${API_BASE}/rooms/deidentification/batch-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderId }),
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Can't create batch deidentification preview.")
    );
  }
  return response.json();
}

// rooms: [{ roomCode, confirmationToken }] taken from the batch preview
export async function runBatchDeidentification(password, rooms) {
  const response = await fetch(`${API_BASE}/rooms/deidentification/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password, rooms }),
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Can't deidentify the selected rooms.")
    );
  }
  return response.json();
}

// Stored fairness self-report for a room: { report, evaluatedAt }, report is null if never run
export async function getFairness(roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/fairness`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Can't get fairness report."));
  }
  return response.json();
}

// Runs a new fairness self-report (spends model tokens, so it needs the admin password)
export async function runFairness(roomCode, password) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/fairness`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Can't run fairness analysis."));
  }
  return response.json();
}

export async function sendModel(model, roomCode) {
  const response = await fetch(`${API_BASE}/rooms/${roomCode}/updateModel`, {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({model: model})
  });

  if (!response.ok) {
    throw new Error("Error updating model");
  }

  return response.json();
}
