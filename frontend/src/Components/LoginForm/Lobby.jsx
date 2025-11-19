import React, { useEffect, useState } from "react";
import "../../styles/Lobby.css";
import { useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import websocketService from "../../services/websocket";
import { FaPlay } from "react-icons/fa";

const Lobby = () => {
  const navigate = useNavigate();
  const { quizId } = useParams();
  const [classId, setClassId] = useState(null);
  const [userRole, setUserRole] = useState(null);
  const [players, setPlayers] = useState([]);
  const [quizTitle, setQuizTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [gameStatus, setGameStatus] = useState("waiting"); // Track game status

  // Fetch lobby data dynamically
  const fetchLobbyData = async () => {
    if (!quizId) {
      setLoading(false);
      return;
    }

    try {
      const token = localStorage.getItem("token");
      if (!token) {
        navigate("/");
        return;
      }

      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const isTeacher = user.role === "teacher";
      const role = user.role || "student";
      setUserRole(role);
      
      // Fetch lobby data based on user role
      if (isTeacher) {
        const response = await axios.get(
          `http://localhost:5000/api/quiz/${quizId}/lobby-details`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        if (response.data) {
          setQuizTitle(response.data.quiz?.title || "");
          if (response.data.players && Array.isArray(response.data.players)) {
            // Get existing players to preserve data
            setPlayers(prev => {
              // Deduplicate players by ID before setting
              // Also ensure each player has normalized ID fields
              const uniquePlayers = response.data.players.reduce((acc, player) => {
                const playerId = String(player.id || player._id || player.userId || '');
                const exists = acc.some(p => {
                  const pId = String(p.id || p._id || p.userId || '');
                  return pId === playerId && pId !== '';
                });
                if (!exists && playerId !== '') {
                  // Normalize player data to ensure consistent ID fields
                  // Always use API data as source of truth
                  const normalizedPlayer = {
                    id: player.id || player._id,
                    _id: player._id || player.id,
                    userId: player.userId || player.id || player._id,
                    firstname: player.firstname,
                    lastname: player.lastname,
                    username: player.username,
                    avatar: player.avatar,
                    joinedAt: player.joinedAt
                  };
                  acc.push(normalizedPlayer);
                }
                return acc;
              }, []);
              console.log('Lobby players (teacher fetch):', uniquePlayers.map(p => ({ id: p.id, name: `${p.firstname} ${p.lastname}` })));
              return uniquePlayers;
            });
          } else {
            setPlayers([]);
          }
          if (response.data.quiz && response.data.quiz.classId) {
            // Ensure classId is a string
            const id = response.data.quiz.classId;
            setClassId(typeof id === 'object' ? id.toString() : id);
          }
          // Update game status for teachers
          if (response.data.status) {
            setGameStatus(response.data.status);
          }
        }
      } else {
        // For students
        try {
          const response = await axios.get(
            `http://localhost:5000/api/quiz/${quizId}/lobby`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );

          if (response.data) {
            setQuizTitle(response.data.quiz?.title || "");
            if (response.data.players && Array.isArray(response.data.players)) {
              // Get current user to protect their data
              const userData = JSON.parse(localStorage.getItem('user') || '{}');
              const currentUserId = String(userData.id || userData._id || '');
              
              // Get existing players to preserve current player's data
              setPlayers(prev => {
                // Deduplicate players by ID before setting
                // Also ensure each player has normalized ID fields
                const uniquePlayers = response.data.players.reduce((acc, player) => {
                  const playerId = String(player.id || player._id || player.userId || '');
                  const exists = acc.some(p => {
                    const pId = String(p.id || p._id || p.userId || '');
                    return pId === playerId && pId !== '';
                  });
                  if (!exists && playerId !== '') {
                    // Find existing player data to preserve (only if IDs match exactly)
                    const existingPlayer = prev.find(p => {
                      const pId = String(p.id || p._id || p.userId || '');
                      return pId === playerId && pId !== '';
                    });
                    
                    // Normalize player data to ensure consistent ID fields
                    // Use API data as source of truth, but only preserve existing data if it's for the same player
                    const normalizedPlayer = {
                      id: player.id || player._id,
                      _id: player._id || player.id,
                      userId: player.userId || player.id || player._id,
                      // Always use API data - it's the source of truth
                      // Only use existing data if IDs match exactly (shouldn't happen, but safety check)
                      firstname: player.firstname,
                      lastname: player.lastname,
                      username: player.username,
                      avatar: player.avatar,
                      joinedAt: player.joinedAt
                    };
                    acc.push(normalizedPlayer);
                  }
                  return acc;
                }, []);
                console.log('Lobby players (student fetch):', uniquePlayers.map(p => ({ id: p.id, name: `${p.firstname} ${p.lastname}`, isCurrent: String(p.id) === currentUserId })));
                return uniquePlayers;
              });
            } else {
              setPlayers([]);
            }
            // Get classId from response (now included directly in response)
            const id = response.data.classId || (response.data.quiz && response.data.quiz.classId);
            if (id) {
              setClassId(typeof id === 'object' ? id.toString() : id);
            }
            
            // Check if game has started and update status
            const gameStatus = response.data.status || "waiting";
            setGameStatus(gameStatus);
            const gameHasStarted = gameStatus === "starting" || gameStatus === "in_progress";
            
            // Check if student is already in the lobby
            const user = JSON.parse(localStorage.getItem('user') || '{}');
            const currentUserId = user.id || user._id;
            const isInLobby = response.data.players && response.data.players.some(p => {
              const pId = String(p.id || p._id || p.userId || '');
              const userId = String(currentUserId || '');
              return pId === userId && pId !== '';
            });
            
            // If game has started
            if (gameHasStarted) {
              // Always allow students to stay in lobby when game has started
              // They can rejoin the game using a button if they want
              // Don't redirect them away - they should be able to see the lobby
              // even if they're not in the player list (they might have left temporarily)
              return; // Always allow students to stay in lobby when game has started
            }
            
            // If game hasn't started, try to rejoin lobby (if not already in)
            // Only attempt to rejoin if student is not already in the lobby
            if (!isInLobby) {
              axios.post(
                `http://localhost:5000/api/quiz/${quizId}/join`,
                {},
                {
                  headers: { Authorization: `Bearer ${token}` },
                }
              ).then(() => {
                // Successfully joined, refresh lobby data
                fetchLobbyData();
              }).catch(async (error) => {
                console.error("Error rejoining lobby:", error);
                // If error is about game already started, don't redirect
                // Students should be able to stay in lobby even if they can't rejoin
                if (error.response && error.response.data && error.response.data.message) {
                  const errorMessage = error.response.data.message;
                  if (errorMessage.includes("already started") || errorMessage.includes("Cannot join")) {
                    // Don't redirect - allow student to stay in lobby
                    // They can use the rejoin button if the game has started
                    console.log("Game has started, but allowing student to stay in lobby");
                    return;
                  }
                }
                // Continue even if rejoin fails for other reasons - might already be in lobby
              });
            }
          }
        } catch (error) {
          console.error("Error fetching lobby for student:", error);
          // If lobby doesn't exist (404), the error response might still have quiz data
          if (error.response && error.response.data && error.response.data.quiz) {
            setQuizTitle(error.response.data.quiz.title || "");
            const id = error.response.data.classId || error.response.data.quiz.classId;
            if (id) {
              setClassId(typeof id === 'object' ? id.toString() : id);
            }
          }
          setPlayers([]);
        }
      }
    } catch (error) {
      console.error("Error fetching lobby data:", error);
      setPlayers([]);
    } finally {
      setLoading(false);
    }
  };

  // Initial fetch and polling
  useEffect(() => {
    fetchLobbyData();

    // Set up polling to refresh lobby data every 1 second (faster for better UX)
    const interval = setInterval(fetchLobbyData, 1000);

    // Cleanup: Remove student from lobby when component unmounts
    return () => {
      clearInterval(interval);
      // Only cleanup if user is a student (teachers don't need to leave on unmount)
      if (userRole === "student" && quizId) {
        const token = localStorage.getItem("token");
        if (token) {
          // Leave lobby silently (don't wait for response)
          axios.post(
            `http://localhost:5000/api/quiz/${quizId}/leave`,
            {},
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          ).catch(() => {
              // Ignore errors during cleanup
            });
          websocketService.leaveQuizRoom(quizId);
        }
      }
    };
  }, [quizId, navigate, userRole]);

  // Set up WebSocket connection for real-time updates
  useEffect(() => {
    if (!quizId) return;

    const token = localStorage.getItem("token");
    if (!token) return;

    websocketService.connect(token, quizId);

    // Listen for player joined lobby event
    const handlePlayerJoined = (data) => {
      console.log("Player joined lobby:", data);
      if (data.quizId === quizId && data.player) {
        // Get current user to protect their data
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        const currentUserId = String(userData.id || userData._id || '');
        const newPlayerId = String(data.player.id || data.player._id || data.player.userId || '');
        
        // Add the new player to the list with improved duplicate check
        setPlayers(prev => {
          // Check if player already exists using multiple ID fields
          const exists = prev.some(p => {
            const pId = String(p.id || p._id || p.userId || '');
            return pId === newPlayerId && pId !== '';
          });
          
          if (exists) {
            // Update existing player, but be careful not to overwrite with wrong data
            return prev.map(p => {
              const pId = String(p.id || p._id || p.userId || '');
              if (pId === newPlayerId && pId !== '') {
                // If this is the current player, preserve their data more carefully
                if (pId === currentUserId && currentUserId !== '') {
                  // For current player, be very conservative - only update if data is clearly for them
                  // Don't overwrite with potentially wrong data
                  return {
                    id: p.id,
                    _id: p._id,
                    userId: p.userId,
                    firstname: p.firstname, // Keep existing firstname
                    lastname: p.lastname, // Keep existing lastname
                    username: p.username, // Keep existing username
                    avatar: p.avatar, // Keep existing avatar
                    joinedAt: p.joinedAt
                  };
                } else {
                  // For other players, update normally but preserve ID fields
                  return {
                    id: p.id, // NEVER change ID
                    _id: p._id, // NEVER change ID
                    userId: p.userId, // NEVER change ID
                    firstname: data.player.firstname || p.firstname,
                    lastname: data.player.lastname || p.lastname,
                    username: data.player.username || p.username,
                    avatar: data.player.avatar || p.avatar,
                    joinedAt: p.joinedAt
                  };
                }
              }
              // Return unchanged if not the player being updated
              return p;
            });
          }
          
          // Add new player with normalized ID fields
          const normalizedPlayer = {
            id: data.player.id || data.player._id,
            _id: data.player._id || data.player.id,
            userId: data.player.userId || data.player.id || data.player._id,
            firstname: data.player.firstname,
            lastname: data.player.lastname,
            username: data.player.username,
            avatar: data.player.avatar
          };
          return [...prev, normalizedPlayer];
        });
      }
    };

    // Listen for player left lobby event
    const handlePlayerLeft = (data) => {
      console.log("Player left lobby:", data);
      if (data.quizId === quizId && data.studentId) {
        // Get current user to ensure we don't remove ourselves
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        const currentUserId = String(userData.id || userData._id || '');
        const leftStudentId = String(data.studentId || '');
        
        console.log('Lobby - Player left: currentUserId=', currentUserId, 'leftStudentId=', leftStudentId);
        
        // Only remove if it's not the current player
        if (currentUserId !== leftStudentId && leftStudentId !== '') {
          // Remove the player from the list using improved ID matching
          setPlayers(prev => {
            console.log('Before removal - lobby players:', prev.map(p => ({ id: p.id, name: `${p.firstname} ${p.lastname}` })));
            const updated = prev.filter(p => {
              const pId = String(p.id || p._id || p.userId || '');
              // Only remove if IDs match exactly and it's not the current player
              const shouldRemove = pId === leftStudentId && pId !== currentUserId && pId !== '';
              if (shouldRemove) {
                console.log('Removing from lobby:', pId, p.firstname, p.lastname);
              }
              return !shouldRemove;
            });
            console.log('After removal - lobby players:', updated.map(p => ({ id: p.id, name: `${p.firstname} ${p.lastname}` })));
            return updated;
          });
        } else {
          console.log('Ignoring player-left-lobby - current user or invalid ID');
        }
      }
    };

    // Students listen for game start event
    const handleGameStarted = () => {
      if (userRole === "student") {
        // Automatically navigate students to game when teacher starts it
        navigate(`/game/${quizId}`);
      }
    };

    websocketService.on('player-joined-lobby', handlePlayerJoined);
    websocketService.on('player-left-lobby', handlePlayerLeft);
    if (userRole === "student") {
      websocketService.on('game-started', handleGameStarted);
    }

    return () => {
      websocketService.off('player-joined-lobby');
      websocketService.off('player-left-lobby');
      if (userRole === "student") {
        websocketService.off('game-started');
      }
      // Cleanup: Leave WebSocket room when component unmounts
      if (quizId) {
        websocketService.leaveQuizRoom(quizId);
      }
    };
  }, [quizId, userRole, navigate]);

  // Handle start game (for teachers)
  const handleStartGame = async () => {
    if (!quizId) {
      alert("Quiz ID is missing. Cannot start game.");
      return;
    }

    if (players.length === 0) {
      alert("No players in the lobby. Wait for students to join before starting the game.");
      return;
    }

    try {
      const token = localStorage.getItem("token");
      if (!token) {
        alert("Please log in again.");
        navigate("/");
        return;
      }

      // Update lobby status to "starting" in the database
      await axios.put(
        `http://localhost:5000/api/quiz/${quizId}/lobby-status`,
        { status: "starting" },
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      // Emit game start event to all players in the quiz room
      websocketService.sendGameState({
        quizId,
        gameState: { status: 'started' }
      });

      // Navigate teacher to game
      navigate(`/game/${quizId}`);
    } catch (error) {
      console.error("Error starting game:", error);
      const errorMessage = error.response?.data?.message || "Failed to start game. Please try again.";
      alert(errorMessage);
    }
  };

  // Handle leave lobby
  const handleLeaveLobby = async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) {
        alert("Please log in again.");
        navigate("/");
        return;
      }

      // Leave WebSocket room if quizId exists
      if (quizId) {
        websocketService.leaveQuizRoom(quizId);

        // Call appropriate API endpoint based on user role
        if (userRole === "teacher") {
          await axios.post(
            `http://localhost:5000/api/quiz/${quizId}/teacher-leave`,
            {},
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
        } else {
          // Student leaving lobby
          await axios.post(
            `http://localhost:5000/api/quiz/${quizId}/leave`,
            {},
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
        }
      }
    } catch (error) {
      console.error("Error leaving lobby:", error);
      // Continue to navigate even if API call fails
    }

    // Always navigate to join-game after leaving (both student and teacher)
    const id = classId ? (typeof classId === 'object' ? classId.toString() : classId) : null;
    
    if (id) {
      // Both redirect to join-game page
      navigate(`/join-game/${id}`);
    } else {
      // Fallback if classId is not available
      if (userRole === "teacher") {
        navigate("/my-class-teacher");
      } else {
        navigate("/my-class");
      }
    }
  };

  // Get avatar URL for player
  const getAvatarUrl = (avatar) => {
    if (!avatar) return "/Assets/avatar.png";
    if (avatar.startsWith('data:image')) {
      return avatar;
    }
    return `/Assets/${avatar}.png`;
  };

  // Handle rejoin game (for students when game has started)
  const handleRejoinGame = () => {
    if (quizId) {
      navigate(`/game/${quizId}`);
    }
  };

  const gameHasStarted = gameStatus === "starting" || gameStatus === "in_progress";

  return (
    <div className="lobby-container">
      <div className="lobby-main">
        <p className="lobby-waiting">
          {gameHasStarted 
            ? (gameStatus === "starting" ? "Game is starting..." : "Game in progress...")
            : "Waiting for players..."
          }
        </p>

        <div className="player-list">
          <div className="player-list-header">Players ({players.length})</div>
          <div className="player-list-slots">
            {loading ? (
              <p style={{ color: "white", textAlign: "center", padding: "20px" }}>
                Loading players...
              </p>
            ) : (
              // Show 8 player slots - filled ones first, then empty ones
              Array.from({ length: 8 }, (_, index) => {
                const player = players[index];
                return (
                  <div 
                    key={player ? (player.id || player._id) : `empty-${index}`} 
                    className={player ? "player-slot filled" : "player-slot"}
                  >
                    {player ? (
                      <>
                        {player.avatar ? (
                          <img
                            src={getAvatarUrl(player.avatar)}
                            alt={player.username || "Player Avatar"}
                            className="player-avatar"
                            onError={(e) => {
                              e.target.src = "/Assets/avatar.png";
                            }}
                          />
                        ) : (
                          <div className="empty-avatar-placeholder"></div>
                        )}
                        <span className="player-username">
                          {player.firstname && player.lastname
                            ? `${player.firstname} ${player.lastname}`
                            : player.username || "Player"}
                        </span>
                      </>
                    ) : (
                      <div className="empty-avatar-placeholder"></div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <aside className="lobby-sidebar">
        {userRole === "teacher" && !gameHasStarted && (
          <button 
            className="lobby-btn start-game-btn" 
            onClick={handleStartGame}
            disabled={players.length === 0}
            style={{
              backgroundColor: players.length === 0 ? "#888" : "#4CAF50",
              marginBottom: "15px",
              cursor: players.length === 0 ? "not-allowed" : "pointer",
              borderRadius: "12px",
              padding: "15px 10px",
              border: "3px solid #000000",
              boxShadow: "0 4px 8px rgba(0, 0, 0, 0.3)",
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              width: "100%"
            }}
          >
            <FaPlay />
            <span>START GAME</span>
          </button>
        )}
        {userRole === "student" && gameHasStarted && (
          <button 
            className="lobby-btn start-game-btn" 
            onClick={handleRejoinGame}
            style={{
              backgroundColor: "#4CAF50",
              marginBottom: "15px",
              cursor: "pointer",
              borderRadius: "12px",
              padding: "15px 10px",
              border: "3px solid #000000",
              boxShadow: "0 4px 8px rgba(0, 0, 0, 0.3)",
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              width: "100%"
            }}
          >
            <FaPlay />
            <span>REJOIN GAME</span>
          </button>
        )}
        <button className="lobby-btn" onClick={handleLeaveLobby}>
          <img src="/Assets/back.png" alt="Leave" />
          <span>LEAVE LOBBY</span>
        </button>
      </aside>
    </div>
  );
};

export default Lobby;
