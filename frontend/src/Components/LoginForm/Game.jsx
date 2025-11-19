import React, { useEffect, useRef, useState, useCallback } from 'react';
import websocketService from '../../services/websocket';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import '../../styles/PhaserGame.css';

const COLLIDABLE_LAYER_NAMES = new Set([
  'Wall',
  'Window',
  'Door',
  'Roof',
  'Trees',
  'Tile Layer 11'
]);

const Game = () => {
  const canvasRef = useRef(null);
  const { quizId } = useParams();
  const navigate = useNavigate();
  const [gameReady, setGameReady] = useState(false);
  const [players, setPlayers] = useState([]);
  const [score, setScore] = useState(0);
  const [quizData, setQuizData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [timeRemaining, setTimeRemaining] = useState(0); // in seconds
  const [isPaused, setIsPaused] = useState(false);
  const [health, setHealth] = useState(100); // Health bar for students (0-100)
  const isPausedRef = useRef(false);
  const gameLoopRef = useRef(null);
  const playersRef = useRef([]);
  const [activeQuestion, setActiveQuestion] = useState(null);
  const [selectedAnswer, setSelectedAnswer] = useState('');
  const [questionFeedback, setQuestionFeedback] = useState(null);
  const questionLockRef = useRef(false);
  const audioCtxRef = useRef(null);
  const audioUnlockedRef = useRef(false);
  const musicGainRef = useRef(null);
  const musicOscillatorsRef = useRef([]);
  const musicPatternIntervalRef = useRef(null);
  const musicStepRef = useRef(0);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  const initAudioContext = useCallback(() => {
    if (audioUnlockedRef.current) return;
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    audioUnlockedRef.current = true;
  }, []);

  const stopBackgroundMusic = useCallback(() => {
    if (musicPatternIntervalRef.current) {
      clearInterval(musicPatternIntervalRef.current);
      musicPatternIntervalRef.current = null;
    }
    musicOscillatorsRef.current.forEach((osc) => {
      try {
        osc.stop();
      } catch (err) {
        // ignore
      }
    });
    musicOscillatorsRef.current = [];
    if (musicGainRef.current) {
      try {
        musicGainRef.current.disconnect();
      } catch (err) {
        // ignore
      }
      musicGainRef.current = null;
    }
  }, []);

  const startBackgroundMusic = useCallback(() => {
    if (!audioUnlockedRef.current || !audioCtxRef.current) return;
    if (musicOscillatorsRef.current.length > 0) return;
    const ctx = audioCtxRef.current;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.connect(ctx.destination);
    musicGainRef.current = gain;

    const createOsc = (type) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.connect(gain);
      osc.start();
      return osc;
    };

    const bassOsc = createOsc('sine');
    const harmonyOsc = createOsc('triangle');
    musicOscillatorsRef.current = [bassOsc, harmonyOsc];

    const chords = [
      { bass: 196, harmony: 294 },
      { bass: 220, harmony: 330 },
      { bass: 247, harmony: 370 },
      { bass: 233, harmony: 349 }
    ];

    const applyChord = () => {
      const chord = chords[musicStepRef.current % chords.length];
      const now = ctx.currentTime;
      bassOsc.frequency.exponentialRampToValueAtTime(chord.bass, now + 0.25);
      harmonyOsc.frequency.exponentialRampToValueAtTime(chord.harmony, now + 0.25);
    };

    applyChord();
    musicPatternIntervalRef.current = setInterval(() => {
      musicStepRef.current = (musicStepRef.current + 1) % chords.length;
      applyChord();
    }, 5000);
  }, []);

  const playSound = useCallback((type) => {
    if (!audioUnlockedRef.current || !audioCtxRef.current) return;
    const ctx = audioCtxRef.current;
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    let frequency = 440;
    let duration = 0.2;
    let waveform = 'triangle';
    let volume = 0.25;

    switch (type) {
      case 'question':
        frequency = 620;
        duration = 0.25;
        waveform = 'sine';
        volume = 0.3;
        break;
      case 'correct':
        frequency = 740;
        duration = 0.35;
        waveform = 'square';
        volume = 0.35;
        break;
      case 'incorrect':
        frequency = 260;
        duration = 0.4;
        waveform = 'sawtooth';
        volume = 0.3;
        break;
      case 'interact':
        frequency = 500;
        duration = 0.2;
        waveform = 'triangle';
        volume = 0.28;
        break;
      default:
        break;
    }

    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
    gainNode.gain.setValueAtTime(volume, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.start();
    oscillator.stop(ctx.currentTime + duration);
  }, []);
  const openQuestionModal = useCallback((question) => {
    if (!question) return;
    questionLockRef.current = true;
    setActiveQuestion(question);
    setSelectedAnswer('');
    setQuestionFeedback(null);
    playSound('question');
  }, [playSound]);

  const closeQuestionModal = () => {
    questionLockRef.current = false;
    setActiveQuestion(null);
    setSelectedAnswer('');
    setQuestionFeedback(null);
  };

  const handleSubmitAnswer = () => {
    if (!activeQuestion || questionFeedback) return;
    let answerValue = selectedAnswer;

    if (activeQuestion.questionType === 'fill_in_the_blank') {
      answerValue = (selectedAnswer || '').trim();
    }

    if (!answerValue) {
      return;
    }

    const normalizedAnswer = (answerValue || '').trim().toLowerCase();
    const normalizedCorrect = (activeQuestion.correctAnswer || '').trim().toLowerCase();
    const isCorrect = normalizedAnswer === normalizedCorrect;

    setQuestionFeedback(isCorrect ? 'correct' : 'incorrect');
    playSound(isCorrect ? 'correct' : 'incorrect');

    websocketService.sendAnswer({
      quizId,
      questionId: activeQuestion._id || activeQuestion.id || activeQuestion.questionText,
      answer: answerValue,
      isCorrect
    });
  };

  const renderQuestionControls = () => {
    if (!activeQuestion) return null;

    if (activeQuestion.questionType === 'multiple_choice') {
      const options = (activeQuestion.options || []).filter(opt => opt && opt.trim() !== '');
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(8px, 2vw, 14px)', marginTop: 'clamp(10px, 2vw, 16px)' }}>
          {options.map((option, index) => {
            const isSelected = selectedAnswer === option;
            return (
              <button
                key={`${option}-${index}`}
                type="button"
                onClick={() => setSelectedAnswer(option)}
                disabled={!!questionFeedback}
                style={{
                  padding: 'clamp(10px, 2.2vw, 14px)',
                  borderRadius: '8px',
                  border: isSelected ? '2px solid #4CAF50' : '1px solid #ccc',
                  backgroundColor: isSelected ? '#e8f5e9' : '#fff',
                  textAlign: 'left',
                  cursor: questionFeedback ? 'not-allowed' : 'pointer',
                  fontWeight: isSelected ? 'bold' : 'normal',
                  fontSize: 'clamp(14px, 3.5vw, 18px)'
                }}
              >
                {option}
              </button>
            );
          })}
        </div>
      );
    }

    if (activeQuestion.questionType === 'true_false') {
      const options = ['True', 'False'];
      return (
        <div style={{ display: 'flex', gap: 'clamp(8px, 2vw, 16px)', marginTop: 'clamp(10px, 2vw, 16px)', flexWrap: 'wrap' }}>
          {options.map(option => {
            const isSelected = selectedAnswer === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setSelectedAnswer(option)}
                disabled={!!questionFeedback}
                style={{
                  flex: '1 1 45%',
                  minWidth: '130px',
                  padding: 'clamp(10px, 2.5vw, 16px)',
                  borderRadius: '8px',
                  border: isSelected ? '2px solid #4CAF50' : '1px solid #ccc',
                  backgroundColor: isSelected ? '#e8f5e9' : '#fff',
                  cursor: questionFeedback ? 'not-allowed' : 'pointer',
                  fontWeight: 'bold',
                  fontSize: 'clamp(14px, 4vw, 18px)'
                }}
              >
                {option}
              </button>
            );
          })}
        </div>
      );
    }

    // fill_in_the_blank or default
    return (
      <input
        type="text"
        value={selectedAnswer}
        disabled={!!questionFeedback}
        onChange={(e) => setSelectedAnswer(e.target.value)}
        placeholder="Type your answer"
        style={{
          width: '100%',
          padding: 'clamp(10px, 2.5vw, 16px)',
          borderRadius: '8px',
          border: '1px solid #ccc',
          marginTop: 'clamp(10px, 2vw, 16px)',
          fontSize: 'clamp(14px, 4vw, 18px)'
        }}
      />
    );
  };
  const DIRECTION_OFFSETS = {
    right: 0,   // FIRST 6 frames
    up: 6,
    left: 12,   // THIRD 6 frames
    down: 18,
  };

  // Check if user is teacher (spectator) or student (player)
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const isTeacher = user.role === 'teacher';
  const isStudent = user.role === 'student';

  // Fetch quiz data to get map and other details
  useEffect(() => {
    const fetchQuizData = async () => {
      try {
        const token = localStorage.getItem('token');
        if (!token) {
          navigate('/');
          return;
        }

        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const isTeacher = user.role === 'teacher';

        // Fetch quiz data based on user role
        let response;
        if (isTeacher) {
          response = await axios.get(
            `http://localhost:5000/api/quiz/${quizId}/lobby-details`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
        } else {
          response = await axios.get(
            `http://localhost:5000/api/quiz/${quizId}/lobby`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
        }

        if (response.data && response.data.quiz) {
          // Store quiz data including classId from response
          const quiz = response.data.quiz;
          // Ensure classId is included (from quiz or response)
          if (!quiz.classId && response.data.classId) {
            quiz.classId = response.data.classId;
          }
          setQuizData(quiz);
          
          // Store players with their names from the API response
          // Ensure all players have consistent ID fields for matching
          if (response.data.players && Array.isArray(response.data.players)) {
            // Get current user to protect their data
            const userData = JSON.parse(localStorage.getItem('user') || '{}');
            const currentUserId = String(userData.id || userData._id || '');
            
            // Use functional update to preserve existing player data
            setPlayers(prev => {
              const normalizedPlayers = response.data.players.map(p => {
                const playerId = String(p.id || p._id || '');
                return {
                  id: p.id || p._id,
                  _id: p._id || p.id,
                  userId: p.userId || p.id || p._id,
                  firstname: p.firstname,
                  lastname: p.lastname,
                  username: p.username,
                  avatar: p.avatar,
                  joinedAt: p.joinedAt
                };
              });
              
              // Merge with existing players to preserve current player's data
              const mergedPlayers = normalizedPlayers.map(apiPlayer => {
                const apiPlayerId = String(apiPlayer.id || apiPlayer._id || apiPlayer.userId || '');
                const isCurrentPlayer = apiPlayerId === currentUserId && currentUserId !== '';
                
                // Find existing player with same ID
                const existingPlayer = prev.find(p => {
                  const pId = String(p.id || p._id || p.userId || '');
                  return pId === apiPlayerId && pId !== '';
                });
                
                // If this is current player and we have existing data, preserve it
                if (isCurrentPlayer && existingPlayer) {
                  console.log('Preserving current player data from existing state:', existingPlayer.firstname, existingPlayer.lastname);
                  return {
                    id: existingPlayer.id,
                    _id: existingPlayer._id,
                    userId: existingPlayer.userId,
                    firstname: existingPlayer.firstname,
                    lastname: existingPlayer.lastname,
                    username: existingPlayer.username,
                    avatar: existingPlayer.avatar,
                    joinedAt: apiPlayer.joinedAt
                  };
                }
                
                // For other players or if no existing data, use API data
                return apiPlayer;
              });
              
              // Deduplicate
              const uniquePlayers = mergedPlayers.reduce((acc, player) => {
                const playerId = String(player.id || player._id || player.userId || '');
                const exists = acc.some(p => {
                  const pId = String(p.id || p._id || p.userId || '');
                  return pId === playerId && pId !== '';
                });
                if (!exists && playerId !== '') {
                  acc.push(player);
                }
                return acc;
              }, []);
              
              console.log('Game - Setting players from API:', uniquePlayers.map(p => ({ 
                id: p.id, 
                name: `${p.firstname} ${p.lastname}`, 
                isCurrent: String(p.id || p._id || p.userId) === currentUserId 
              })));
              playersRef.current = uniquePlayers;
              return uniquePlayers;
            });
          }
          
          // Set timer based on difficulty
          const difficulty = response.data.quiz.difficulty || 'easy';
          let minutes = 45; // default easy
          if (difficulty === 'medium') {
            minutes = 30;
          } else if (difficulty === 'hard') {
            minutes = 15;
          }
          setTimeRemaining(minutes * 60); // Convert to seconds
        } else {
          console.error('Quiz data not found in response:', response.data);
          setLoading(false);
          return;
        }
      } catch (error) {
        console.error('Error fetching quiz data:', error);
        // Set a default map if fetch fails
        setQuizData({ map: 'house' });
      } finally {
        setLoading(false);
      }
    };

    if (quizId) {
      fetchQuizData();
    }
  }, [quizId, navigate]);

  useEffect(() => {
    // Don't initialize game until quiz data is loaded
    if (loading || !canvasRef.current) {
      return;
    }

    // Initialize WebSocket connection
    const token = localStorage.getItem('token');
    if (!token) {
      alert('Please login to play');
      navigate('/');
      return;
    }

    websocketService.connect(token, quizId);

    // Set up WebSocket event listeners
    websocketService.on('player-joined', (data) => {
      console.log('Player joined:', data);
      // Ensure data has all necessary fields
      const playerData = {
        id: data.id || data._id || data.userId,
        _id: data._id || data.id || data.userId,
        userId: data.userId || data.id || data._id,
        firstname: data.firstname,
        lastname: data.lastname,
        username: data.username,
        avatar: data.avatar,
        userRole: data.userRole
      };
      
      setPlayers(prev => {
        // Get current user to ensure we don't overwrite our own data incorrectly
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        const currentUserId = String(userData.id || userData._id || '');
        const newPlayerId = String(playerData.id || playerData._id || playerData.userId || '');
        
        // Check if player already exists
        const exists = prev.some(p => {
          const pId = String(p.id || p._id || p.userId || '');
          return pId === newPlayerId && pId !== '';
        });
        
        if (exists) {
          // Update existing player with new data, but preserve current player's data
          const updated = prev.map(p => {
            const pId = String(p.id || p._id || p.userId || '');
            if (pId === newPlayerId && pId !== '') {
              // If this is the current player, NEVER overwrite their data
              if (pId === currentUserId && currentUserId !== '') {
                // For current player, keep ALL existing data - don't update from WebSocket
                console.log('Preserving current player data:', p.firstname, p.lastname);
                return {
                  id: p.id,
                  _id: p._id,
                  userId: p.userId,
                  firstname: p.firstname, // Keep existing
                  lastname: p.lastname, // Keep existing
                  username: p.username, // Keep existing
                  avatar: p.avatar, // Keep existing
                  userRole: p.userRole || playerData.userRole
                };
              } else {
                // For other players, update normally but preserve ID fields
                return {
                  id: p.id, // NEVER change
                  _id: p._id, // NEVER change
                  userId: p.userId, // NEVER change
                  firstname: playerData.firstname || p.firstname,
                  lastname: playerData.lastname || p.lastname,
                  username: playerData.username || p.username,
                  avatar: playerData.avatar || p.avatar,
                  userRole: playerData.userRole || p.userRole
                };
              }
            }
            // Return unchanged if not the player being updated
            return p;
          });
          playersRef.current = updated;
          return updated;
        } else {
          // Add new player with normalized data
          const normalizedPlayer = {
            id: playerData.id || playerData._id || playerData.userId,
            _id: playerData._id || playerData.id || playerData.userId,
            userId: playerData.userId || playerData.id || playerData._id,
            firstname: playerData.firstname,
            lastname: playerData.lastname,
            username: playerData.username,
            avatar: playerData.avatar,
            userRole: playerData.userRole
          };
          const updated = [...prev, normalizedPlayer];
          playersRef.current = updated;
          return updated;
        }
      });
      
      // Also update otherPlayers if it exists
      if (gameStateRef.current && playerData.id) {
        const userId = playerData.id || playerData._id || playerData.userId;
        if (gameStateRef.current.otherPlayers[userId]) {
          gameStateRef.current.otherPlayers[userId].firstname = playerData.firstname || gameStateRef.current.otherPlayers[userId].firstname;
          gameStateRef.current.otherPlayers[userId].lastname = playerData.lastname || gameStateRef.current.otherPlayers[userId].lastname;
          gameStateRef.current.otherPlayers[userId].username = playerData.username || gameStateRef.current.otherPlayers[userId].username;
        }
      }
    });

    websocketService.on('player-left', (data) => {
      console.log('Player left event received:', data);
      // Get current user to ensure we don't remove ourselves
      const userData = JSON.parse(localStorage.getItem('user') || '{}');
      const currentUserId = String(userData.id || userData._id || '');
      const leftUserId = String(data.userId || data.id || data._id || '');
      
      console.log('Player-left - Current user ID:', currentUserId, 'Left user ID:', leftUserId);
      console.log('Player-left - Full data:', data);
      
      // CRITICAL: Only process if we have valid, non-empty IDs and they're different
      if (!leftUserId || leftUserId === '' || leftUserId === 'undefined' || leftUserId === 'null') {
        console.log('Ignoring player-left - invalid leftUserId');
        return;
      }
      
      if (!currentUserId || currentUserId === '' || currentUserId === 'undefined' || currentUserId === 'null') {
        console.log('Ignoring player-left - invalid currentUserId');
        return;
      }
      
      // Only remove if it's NOT the current player
      if (currentUserId === leftUserId) {
        console.log('Ignoring player-left - this is the current user, not removing');
        return;
      }
      
      // Remove the player with strict ID matching
      setPlayers(prev => {
        console.log('Before removal - all players:', prev.map(p => ({ 
          id: p.id, 
          _id: p._id, 
          userId: p.userId,
          name: `${p.firstname} ${p.lastname}`,
          isCurrent: String(p.id || p._id || p.userId) === currentUserId
        })));
        
        const updated = prev.filter(p => {
          // Get all possible ID fields for this player
          const pId = String(p.id || '');
          const p_id = String(p._id || '');
          const pUserId = String(p.userId || '');
          
          // Check if ANY of the player's IDs match the left user's ID
          const matchesLeftUser = (pId === leftUserId && pId !== '') || 
                                  (p_id === leftUserId && p_id !== '') || 
                                  (pUserId === leftUserId && pUserId !== '');
          
          // Check if ANY of the player's IDs match the current user's ID
          const matchesCurrentUser = (pId === currentUserId && pId !== '') || 
                                    (p_id === currentUserId && p_id !== '') || 
                                    (pUserId === currentUserId && pUserId !== '');
          
          // NEVER remove if it matches current user
          if (matchesCurrentUser) {
            console.log('Keeping current player:', p.firstname, p.lastname, 'IDs:', { pId, p_id, pUserId });
            return true;
          }
          
          // Remove only if it matches left user and NOT current user
          if (matchesLeftUser) {
            console.log('Removing player:', p.firstname, p.lastname, 'IDs:', { pId, p_id, pUserId }, 'matches leftUserId:', leftUserId);
            return false;
          }
          
          // Keep all other players
          return true;
        });
        
        console.log('After removal - remaining players:', updated.map(p => ({ 
          id: p.id, 
          name: `${p.firstname} ${p.lastname}`,
          isCurrent: String(p.id || p._id || p.userId) === currentUserId
        })));
        
        playersRef.current = updated;
        return updated;
      });
      
      // Remove player from game state (only if it's not the current player)
      if (gameStateRef.current && leftUserId && currentUserId !== leftUserId) {
        // Use the leftUserId to delete from otherPlayers
        const keysToDelete = Object.keys(gameStateRef.current.otherPlayers).filter(key => {
          const keyId = String(key || '');
          return keyId === leftUserId && keyId !== currentUserId;
        });
        keysToDelete.forEach(key => {
          console.log('Removing from otherPlayers:', key);
          delete gameStateRef.current.otherPlayers[key];
        });
      }
    });

    websocketService.on('player-moved', (data) => {
      console.log('Player moved - Full data:', {
        userId: data.userId,
        position: data.position,
        direction: data.direction,
        facingDirection: data.facingDirection,
        currentFrame: data.currentFrame
      });
      // Update other players' positions in the game
      if (gameStateRef.current) {
        gameStateRef.current.updatePlayerPosition({
          userId: data.userId,
          position: data.position,
          direction: data.direction,
          facingDirection: data.facingDirection,
          currentFrame: data.currentFrame
        });
      }
    });

    // Listen for initial player positions when they join
    websocketService.on('player-joined-lobby', (data) => {
      console.log('Player joined lobby:', data);
      // Store player name if available
      if (data.player && gameStateRef.current) {
        const userId = data.player.id || data.player._id || data.player.userId;
        if (userId) {
          // Update name in otherPlayers if it exists
          if (gameStateRef.current.otherPlayers[userId]) {
            gameStateRef.current.otherPlayers[userId].firstname = data.player.firstname || gameStateRef.current.otherPlayers[userId].firstname;
            gameStateRef.current.otherPlayers[userId].lastname = data.player.lastname || gameStateRef.current.otherPlayers[userId].lastname;
            gameStateRef.current.otherPlayers[userId].username = data.player.username || gameStateRef.current.otherPlayers[userId].username;
          }
          // Also ensure player is in playersRef for future lookups
          if (playersRef.current) {
            const existingPlayer = playersRef.current.find(p => {
              const pId = String(p.id || p._id || p.userId || '');
              const otherId = String(userId || '');
              return pId === otherId && pId !== '';
            });
            if (!existingPlayer) {
              // Add player to playersRef if not already there
              playersRef.current = [...playersRef.current, {
                id: userId,
                _id: userId,
                userId: userId,
                firstname: data.player.firstname,
                lastname: data.player.lastname,
                username: data.player.username
              }];
            } else {
              // Update existing player data
              existingPlayer.firstname = data.player.firstname || existingPlayer.firstname;
              existingPlayer.lastname = data.player.lastname || existingPlayer.lastname;
              existingPlayer.username = data.player.username || existingPlayer.username;
            }
          }
        }
      }
      if (gameStateRef.current && data.position) {
        gameStateRef.current.updatePlayerPosition({
          userId: data.userId || data.id || (data.player && (data.player.id || data.player._id)),
          position: data.position
        });
      }
    });

    websocketService.on('answer-submitted', (data) => {
      console.log('Answer submitted:', data);
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      const currentUserId = user.id;
      
      if (data.isCorrect && data.userId === currentUserId) {
        setScore(prev => prev + 10);
      }
    });

    // Listen for game pause/resume events
    websocketService.on('game-state-updated', (data) => {
      if (data.gameState && data.gameState.status === 'paused') {
        setIsPaused(true);
      } else if (data.gameState && data.gameState.status === 'resumed') {
        setIsPaused(false);
      }
    });

    // Game state
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    
    // Set canvas to fullscreen
    const updateCanvasSize = () => {
    const dpr = window.devicePixelRatio || 1;

    const cssWidth = window.innerWidth;
    const cssHeight = window.innerHeight;

    canvas.style.width = cssWidth + "px";
    canvas.style.height = cssHeight + "px";

    canvas.width = Math.floor(cssWidth * dpr);
    canvas.height = Math.floor(cssHeight * dpr);

    // Draw using CSS pixel units for consistency
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  };
    
    updateCanvasSize();
    window.addEventListener('resize', updateCanvasSize);

    // Game state object
    const gameState = {
      mapCanvas: null,
      mapCtx: null,
      dpr: window.devicePixelRatio || 1,
      targetFPS: 60,
      frameDuration: 1000 / 60,
      accumulator: 0,

      map: null,
      mapImage: null,
      mapScale: 1,
      collidableLayers: [],
      player: {
        x: 400,
        y: 300,
        width: 24,
        height: 24,
        speed: 200,
        velocityX: 0,
        velocityY: 0,
        sprite: null,
        currentFrame: 0,
        animationFrame: 0,
        direction: 'idle',
        facingDirection: 'down' // 'up', 'down', 'left', 'right'
      },
      interactables: [],
      nextQuestionIndex: 0,
      otherPlayers: {},
      keys: {},
      lastTime: 0,
      lastPositionUpdate: 0,
      camera: { 
        x: 0, 
        y: 0,
        targetX: 0,
        targetY: 0,
        velocityX: 0, // Camera velocity for smooth movement
        velocityY: 0,
        smoothing: 0.1 // Exponential smoothing factor (lower = smoother)
      },
      
      // Update player position from WebSocket
      updatePlayerPosition: function(data) {
        if (isPausedRef.current) return;
        const { userId, position, direction, facingDirection, currentFrame } = data;
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        const currentUserId = userData.id || userData._id;
        const currentUserRole = userData.role;
        
        // For teachers, show all students. For students, skip themselves.
        if (currentUserRole === 'student' && userId === currentUserId) {
          return; // Skip current player (only for students)
        }
        
        // Try to find player name from players ref (improved ID matching)
        // Do this before creating/updating to ensure we have the name
        const playerData = playersRef.current.find(p => {
          const pId = String(p.id || p._id || p.userId || '');
          const otherId = String(userId || '');
          return pId === otherId && pId !== '';
        });
        
        // Update or create player position
        if (!this.otherPlayers[userId]) {
          this.otherPlayers[userId] = {
            x: position.x,
            y: position.y,
            width: 24,
            height: 24,
            userId: userId,
            facingDirection: facingDirection || 'down',
            direction: direction || 'idle',
            currentFrame: currentFrame || 0,
            lastUpdateTime: performance.now(),
            firstname: playerData?.firstname,
            lastname: playerData?.lastname,
            username: playerData?.username
          };
        } else {
          this.otherPlayers[userId].x = position.x;
          this.otherPlayers[userId].y = position.y;
          // Always update direction, facingDirection, and currentFrame if provided
          // Use explicit checks to ensure we update even if value is 0 or empty string
          if (facingDirection !== undefined && facingDirection !== null) {
            this.otherPlayers[userId].facingDirection = facingDirection;
          }
          if (direction !== undefined && direction !== null && direction !== '') {
            this.otherPlayers[userId].direction = direction;
          }
          if (currentFrame !== undefined && currentFrame !== null) {
            this.otherPlayers[userId].currentFrame = currentFrame;
          }
          this.otherPlayers[userId].lastUpdateTime = performance.now();
          
          // Always try to update player name from playersRef if available
          // This ensures names are updated even if they arrive after position updates
          if (playerData) {
            // Update name if we have better data or if it's missing
            if (playerData.firstname && (!this.otherPlayers[userId].firstname || this.otherPlayers[userId].firstname === 'Player')) {
              this.otherPlayers[userId].firstname = playerData.firstname;
            }
            if (playerData.lastname && (!this.otherPlayers[userId].lastname || this.otherPlayers[userId].lastname === '')) {
              this.otherPlayers[userId].lastname = playerData.lastname;
            }
            if (playerData.username && (!this.otherPlayers[userId].username || this.otherPlayers[userId].username === '')) {
              this.otherPlayers[userId].username = playerData.username;
            }
          }
        }
      }
    };

    const gameStateRef = { current: gameState };

    // Load map
    const loadMap = async () => {
      try {
        // Load map JSON
        const mapResponse = await fetch('/Map/urban1..json');
        const mapData = await mapResponse.json();
        gameState.map = mapData;

        // Load tileset data if tileset has external source
        if (mapData.tilesets && mapData.tilesets[0] && mapData.tilesets[0].source) {
          const tilesetSource = mapData.tilesets[0].source;
          const tilesetResponse = await fetch(`/Map/${tilesetSource}`);
          const sourceIsTsx = tilesetSource.endsWith('.tsx');

          if (sourceIsTsx) {
            // Parse TSX (XML) to extract tileset metadata
            const tilesetText = await tilesetResponse.text();
            let tilesetElement = null;
            if (typeof window !== 'undefined' && typeof DOMParser !== 'undefined') {
              const parser = new DOMParser();
              const xmlDoc = parser.parseFromString(tilesetText, 'application/xml');
              tilesetElement = xmlDoc.querySelector('tileset');
            }
            if (!tilesetElement) {
              throw new Error('Invalid TSX file: missing tileset element');
            }

            const imageElement = tilesetElement.querySelector('image');
            const getIntAttr = (el, attr, fallback) => {
              const value = el?.getAttribute(attr);
              return value !== null && value !== undefined
                ? parseInt(value, 10) || fallback
                : fallback;
            };

            mapData.tilesets[0] = {
              ...mapData.tilesets[0],
              name: tilesetElement.getAttribute('name') || mapData.tilesets[0].name,
              tilewidth: getIntAttr(tilesetElement, 'tilewidth', mapData.tilewidth || 16),
              tileheight: getIntAttr(tilesetElement, 'tileheight', mapData.tileheight || 16),
              spacing: getIntAttr(tilesetElement, 'spacing', mapData.tilesets[0].spacing || 0),
              margin: getIntAttr(tilesetElement, 'margin', mapData.tilesets[0].margin || 0),
              tilecount: getIntAttr(tilesetElement, 'tilecount', mapData.tilesets[0].tilecount || 0),
              columns: getIntAttr(tilesetElement, 'columns', mapData.tilesets[0].columns || 0),
              image: imageElement?.getAttribute('source') || mapData.tilesets[0].image,
              imagewidth: getIntAttr(imageElement, 'width', mapData.tilesets[0].imagewidth || 0),
              imageheight: getIntAttr(imageElement, 'height', mapData.tilesets[0].imageheight || 0)
            };
          } else {
            const tilesetData = await tilesetResponse.json();
            // Merge tileset data into the tileset object
            Object.assign(mapData.tilesets[0], tilesetData);
          }
        }

        // Load tileset image
        const tilesetImage = new Image();
        let imageSource = mapData.tilesets?.[0]?.image || 'tilemap.png';
        if (!imageSource.startsWith('/')) {
          imageSource = `/Map/${imageSource}`;
        }
        tilesetImage.src = imageSource;
        await new Promise((resolve, reject) => {
          tilesetImage.onload = resolve;
          tilesetImage.onerror = reject;
        });
        gameState.mapImage = tilesetImage;

        // Calculate scale - same dimension for both players and spectators
        const mapWidth = mapData.width * mapData.tilewidth;
        const mapHeight = mapData.height * mapData.tileheight;
        const scaleX = canvas.width / mapWidth;
        const scaleY = canvas.height / mapHeight;
        const baseScale = Math.max(scaleX, scaleY);
        
        // Use same scale for both teachers and students
        gameState.mapScale = baseScale;

        const getObjectProperty = (object, propName) => {
          if (!object?.properties) return undefined;
          const prop = object.properties.find((property) => property.name === propName);
          return prop ? prop.value : undefined;
        };

        // Find all object layers in the map (trees, doors, etc.)
        const allObjectLayers = (mapData.layers || []).filter(
          (layer) => layer.type === 'objectgroup' && Array.isArray(layer.objects)
        );

        console.log('Found object layers:', allObjectLayers.length, allObjectLayers.map(l => l.name));

        // Collect all objects from all object layers
        const allMapObjects = [];
        allObjectLayers.forEach((layer) => {
          if (Array.isArray(layer.objects)) {
            console.log(`Layer "${layer.name}" has ${layer.objects.length} objects`);
            layer.objects.forEach((obj) => {
              const objName = obj.name || getObjectProperty(obj, 'name') || '';
              const objType = getObjectProperty(obj, 'type') || obj.type || '';
              
              // Include ALL objects from object layers (more permissive)
              // Only exclude if explicitly marked as non-interactable
              const isNonInteractable = objName.toLowerCase().includes('non-interactable') || 
                                       objType.toLowerCase().includes('non-interactable');
              
              if (!isNonInteractable) {
                allMapObjects.push({
                  id: obj.id || `obj-${allMapObjects.length}`,
                  x: obj.x * gameState.mapScale,
                  y: obj.y * gameState.mapScale,
                  width: (obj.width || 32) * gameState.mapScale, // Default size if not specified
                  height: (obj.height || 32) * gameState.mapScale,
                  name: objName || 'Object',
                  type: objType || 'generic',
                  objectType: objType || objName || 'generic', // Store for reference
                  triggered: false
                });
              }
            });
          }
        });

        console.log(`Total map objects found: ${allMapObjects.length}`);

        // Determine collidable layers
        gameState.collidableLayers = (mapData.layers || []).filter((layer) => {
          if (layer.type !== 'tilelayer') return false;
          if (COLLIDABLE_LAYER_NAMES.has(layer.name)) return true;
          if (Array.isArray(layer.properties)) {
            return layer.properties.some(
              (prop) => prop.name === 'collidable' && prop.value === true
            );
          }
          return false;
        });

        // Assign questions to existing map objects
        const questions = quizData?.questions || [];
        console.log(`Questions available: ${questions.length}, Map objects: ${allMapObjects.length}`);
        
        if (allMapObjects.length > 0 && questions.length > 0) {
          // Shuffle objects to randomize question assignment
          const shuffledObjects = [...allMapObjects].sort(() => Math.random() - 0.5);
          
          // Assign questions to objects (one question per object, cycling through questions)
          gameState.interactables = shuffledObjects.map((obj, index) => ({
            ...obj,
            questionIndex: index % questions.length, // Cycle through questions
            hasQuestion: true // Mark that this object has a question
          }));
          
          console.log(`✅ Assigned questions to ${gameState.interactables.length} existing map objects`);
          console.log('Sample interactable:', gameState.interactables[0]);
        } else {
          gameState.interactables = [];
          if (allMapObjects.length === 0) {
            console.warn('⚠️ No interactable objects found in map. Make sure your map has object layers with objects.');
            console.warn('Map layers:', mapData.layers?.map(l => ({ name: l.name, type: l.type })));
          }
          if (questions.length === 0) {
            console.warn('⚠️ No questions available to assign to map objects.');
          }
        }

        console.log('Map loaded successfully', { mapWidth, mapHeight, scale: gameState.mapScale, isTeacher });
        renderMapToCanvas(gameState);
        
        // Initialize camera position
        const mapPixelWidth = mapWidth * gameState.mapScale;
        const mapPixelHeight = mapHeight * gameState.mapScale;
        const canvasWidth = canvas.width / gameState.dpr;
        const canvasHeight = canvas.height / gameState.dpr;
        
        if (isTeacher) {
          // Teachers: camera at 0,0 to show full map
          gameState.camera.x = 0;
          gameState.camera.y = 0;
          gameState.camera.targetX = 0;
          gameState.camera.targetY = 0;
        } else {
          // Students: center camera on map
          gameState.camera.x = Math.max(0, (mapPixelWidth - canvasWidth) / 2);
          gameState.camera.y = Math.max(0, (mapPixelHeight - canvasHeight) / 2);
          gameState.camera.targetX = gameState.camera.x;
          gameState.camera.targetY = gameState.camera.y;
        }
      } catch (error) {
        console.error('Error loading map:', error);
      }
    };

    function renderMapToCanvas(state) {
    const map = state.map;
    const tilesetImg = state.mapImage;
    if (!map || !tilesetImg) {
      console.error('Cannot render map: missing map or tileset image', { hasMap: !!map, hasTileset: !!tilesetImg });
      return;
    }

    const mapPixelWidth = map.width * map.tilewidth * state.mapScale;
    const mapPixelHeight = map.height * map.tileheight * state.mapScale;

    const dpr = state.dpr;

    const off = document.createElement('canvas');
    off.width = Math.ceil(mapPixelWidth * dpr);
    off.height = Math.ceil(mapPixelHeight * dpr);
    off.style.width = mapPixelWidth + 'px';
    off.style.height = mapPixelHeight + 'px';

    const offCtx = off.getContext('2d');
    offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    offCtx.imageSmoothingEnabled = false;

    // Fill background first to verify canvas is working
    offCtx.fillStyle = '#87CEEB'; // Sky blue background
    offCtx.fillRect(0, 0, mapPixelWidth, mapPixelHeight);

    const tileset = map.tilesets[0];
    if (!tileset) {
      console.error('No tileset found in map');
      return;
    }
    
    // Use map tilewidth/tileheight if tileset doesn't have them
    const tw = tileset.tilewidth || map.tilewidth;
    const th = tileset.tileheight || map.tileheight;
    const tilesPerRow = tileset.columns || Math.floor((tileset.imagewidth || tilesetImg.width) / (tw + (tileset.spacing || 0)));
    const spacing = tileset.spacing || 0;
    const margin = tileset.margin || 0;
    
    console.log('Tileset info:', { 
      columns: tilesPerRow, 
      tilewidth: tw, 
      tileheight: th, 
      spacing, 
      margin,
      imagewidth: tileset.imagewidth || tilesetImg.width,
      imageheight: tileset.imageheight || tilesetImg.height
    });

    let tilesDrawn = 0;
    if (!map.layers || map.layers.length === 0) {
      console.warn('Map has no layers');
    } else {
      map.layers.forEach(layer => {
        if (layer.type !== "tilelayer") return;
        if (!layer.data || !Array.isArray(layer.data)) {
          console.warn('Layer has no data array:', layer.name);
          return;
        }

        for (let y = 0; y < layer.height; y++) {
          for (let x = 0; x < layer.width; x++) {
            const idx = y * layer.width + x;
            const gid = layer.data[idx];
            if (!gid || gid === 0) continue;

            const localId = gid - tileset.firstgid;
            if (localId < 0) continue; // Skip invalid tile IDs
            
            const sx = (localId % tilesPerRow) * (tw + spacing) + margin;
            const sy = Math.floor(localId / tilesPerRow) * (th + spacing) + margin;

            offCtx.drawImage(
              tilesetImg,
              sx, sy, tw, th,
              x * tw * state.mapScale,
              y * th * state.mapScale,
              tw * state.mapScale,
              th * state.mapScale
            );
            tilesDrawn++;
          }
        }
      });
    }

    console.log(`Rendered ${tilesDrawn} tiles to map canvas`, {
      mapCanvasSize: { width: off.width, height: off.height },
      mapPixelSize: { width: mapPixelWidth, height: mapPixelHeight },
      dpr: dpr
    });

    state.mapCanvas = off;
    state.mapCtx = offCtx;
  }


    // Load character sprites
    const loadCharacterSprites = async () => {
      try {
        const idleImage = new Image();
        idleImage.src = '/Character/Adam_idle_anim_16x16.png';
        await new Promise((resolve, reject) => {
          idleImage.onload = () => {
            console.log('Idle sprite loaded:', {
              width: idleImage.width,
              height: idleImage.height,
              naturalWidth: idleImage.naturalWidth,
              naturalHeight: idleImage.naturalHeight
            });
            resolve();
          };
          idleImage.onerror = (err) => {
            console.error('Failed to load idle sprite:', err);
            reject(err);
          };
        });
        gameState.player.idleSprite = idleImage;

        const runImage = new Image();
        runImage.src = '/Character/Adam_run_16x16.png';
        await new Promise((resolve, reject) => {
          runImage.onload = () => {
            console.log('Run sprite loaded:', {
              width: runImage.width,
              height: runImage.height,
              naturalWidth: runImage.naturalWidth,
              naturalHeight: runImage.naturalHeight
            });
            resolve();
          };
          runImage.onerror = (err) => {
            console.error('Failed to load run sprite:', err);
            reject(err);
          };
        });
        gameState.player.runSprite = runImage;
        gameState.player.sprite = idleImage;
        
        // Store sprites in gameState for use by other players (for teachers to see students)
        gameState.idleSprite = idleImage;
        gameState.runSprite = runImage;

        console.log('Character sprites loaded successfully');
      } catch (error) {
        console.error('Error loading character sprites:', error);
      }
    };

    // Initialize game
    const initGame = async () => {
      await loadMap();
      // Load character sprites for both teachers and students (teachers need them to see students)
      await loadCharacterSprites();
      setGameReady(true);
    };

    initGame();

    // Keyboard input
    const handleKeyDown = (e) => {
      initAudioContext();
      startBackgroundMusic();
      if (isTeacher) return; // Teachers can't control
      if (isPausedRef.current) return; // Don't allow movement when paused
      gameState.keys[e.key.toLowerCase()] = true;
    };

    const handleKeyUp = (e) => {
      if (isTeacher) return;
      if (isPausedRef.current) return; // Don't allow movement when paused
      gameState.keys[e.key.toLowerCase()] = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    // Update camera to follow player (optimized for 60fps)
    const updateCamera = (state, deltaTime) => {
      const camera = state.camera;
      const dpr = state.dpr || 1;
      const canvasWidth = canvas.width / dpr;
      const canvasHeight = canvas.height / dpr;
      
      if (isTeacher) {
        // For teachers: disable camera movement, show entire map (same as students now)
        camera.x = 0;
        camera.y = 0;
        camera.targetX = 0;
        camera.targetY = 0;
        camera.velocityX = 0;
        camera.velocityY = 0;
        return; // Skip camera smoothing for teachers
      } else {
        // For students: follow their own player with a deadzone (same map scale as teachers)
        // This prevents the camera from constantly adjusting for tiny movements
        const player = state.player;
        const deadzoneWidth = canvasWidth * 0.25; // 25% of screen width
        const deadzoneHeight = canvasHeight * 0.25; // 25% of screen height
        
        // Calculate ideal camera position (player centered)
        const idealCameraX = player.x - canvasWidth / 2;
        const idealCameraY = player.y - canvasHeight / 2;
        
        // Calculate player position relative to current camera center
        const playerOffsetX = player.x - (camera.x + canvasWidth / 2);
        const playerOffsetY = player.y - (camera.y + canvasHeight / 2);
        
        // Only update target if player is outside deadzone
        // This creates a "soft" deadzone where small movements don't trigger camera movement
        if (Math.abs(playerOffsetX) > deadzoneWidth / 2) {
          camera.targetX = idealCameraX;
        } else {
          // Player is in deadzone - keep camera target stable to prevent jitter
          // But allow slight movement if player is moving towards edge
          camera.targetX = camera.x + (idealCameraX - camera.x) * 0.1; // Very slow drift
        }
        
        if (Math.abs(playerOffsetY) > deadzoneHeight / 2) {
          camera.targetY = idealCameraY;
        } else {
          // Player is in deadzone - keep camera target stable
          camera.targetY = camera.y + (idealCameraY - camera.y) * 0.1; // Very slow drift
        }
      }
      
      // Use exponential smoothing for stable camera movement
      // This approach reduces jitter by smoothing both position and velocity
      const smoothing = camera.smoothing;
      
      // Calculate distance to target
      const diffX = camera.targetX - camera.x;
      const diffY = camera.targetY - camera.y;
      
      // Apply exponential smoothing to velocity
      // This creates a smooth acceleration/deceleration effect
      const targetVelocityX = diffX * (1 - smoothing) * 60; // Scale by 60 for frame-rate independence
      const targetVelocityY = diffY * (1 - smoothing) * 60;
      
      camera.velocityX += (targetVelocityX - camera.velocityX) * smoothing;
      camera.velocityY += (targetVelocityY - camera.velocityY) * smoothing;
      
      // Apply velocity to position
      camera.x += camera.velocityX * deltaTime;
      camera.y += camera.velocityY * deltaTime;
      
      // If very close to target, snap and stop velocity to prevent jitter
      if (Math.abs(diffX) < 1 && Math.abs(diffY) < 1) {
        camera.x = camera.targetX;
        camera.y = camera.targetY;
        camera.velocityX = 0;
        camera.velocityY = 0;
      }
      
      // Clamp camera to map bounds
      if (state.map) {
        const mapWidth = state.map.width * state.map.tilewidth * state.mapScale;
        const mapHeight = state.map.height * state.map.tileheight * state.mapScale;
        camera.x = Math.max(0, Math.min(mapWidth - canvasWidth, camera.x));
        camera.y = Math.max(0, Math.min(mapHeight - canvasHeight, camera.y));
      }
    };

    // Fixed timestep game loop for consistent 60fps
    const gameLoop = (currentTime) => {
      // If paused, only draw the current frame (no updates)
      if (isPausedRef.current) {
        // Reset any active movement
        gameState.player.velocityX = 0;
        gameState.player.velocityY = 0;
        gameState.player.direction = 'idle';
        Object.keys(gameState.keys).forEach(key => {
          gameState.keys[key] = false;
        });
        
        // Still draw the map and players (frozen state)
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        if (gameState.map && gameState.mapImage && gameState.mapCanvas) {
          drawMap(ctx, gameState, canvas);
        }

        if (!isTeacher) {
          drawPlayer(ctx, gameState);
        }

        drawOtherPlayers(ctx, gameState);

        if (isTeacher) {
          ctx.fillStyle = 'white';
          ctx.font = 'bold 32px Arial';
          ctx.strokeStyle = 'black';
          ctx.lineWidth = 4;
          ctx.strokeText('SPECTATOR MODE', canvas.width / 2 - 150, 50);
          ctx.fillText('SPECTATOR MODE', canvas.width / 2 - 150, 50);
          
          ctx.font = '18px Arial';
          ctx.strokeText('You are watching the game', canvas.width / 2 - 120, 100);
          ctx.fillText('You are watching the game', canvas.width / 2 - 120, 100);
        }
        
        // Schedule next frame even when paused (so UI remains responsive)
        gameLoopRef.current = requestAnimationFrame(gameLoop);
        return;
      }

      if (!gameState.lastTime) {
        gameState.lastTime = currentTime;
      }

      // Calculate frame delta
      let frameTime = currentTime - gameState.lastTime;
      gameState.lastTime = currentTime;

      // Cap frame time to prevent spiral of death
      const maxFrameTime = gameState.frameDuration * 5; // Max 5 frames worth
      if (frameTime > maxFrameTime) {
        frameTime = maxFrameTime;
      }

      // Add to accumulator
      gameState.accumulator += frameTime;

      // Update game logic at fixed timestep (60fps)
      const fixedDeltaTime = gameState.frameDuration / 1000; // Convert to seconds
      while (gameState.accumulator >= gameState.frameDuration) {
        // Update player (only for students) - this should be in fixed timestep
        if (!isTeacher) {
          updatePlayer(gameState, fixedDeltaTime);
        }

        gameState.accumulator -= gameState.frameDuration;
      }
      
      // Update camera once per frame (not in fixed timestep) for smoother movement
      // Use actual frame time for camera smoothing to avoid jitter
      const actualDeltaTime = frameTime / 1000; // Convert to seconds
      updateCamera(gameState, actualDeltaTime);

      // Clear canvas - save transform, reset, clear, restore
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();

      // Draw map
      if (gameState.map && gameState.mapImage && gameState.mapCanvas) {
        drawMap(ctx, gameState, canvas);
        // Draw question objects on top of map
        drawQuestionObjects(ctx, gameState);
      } else {
        // Debug: show why map isn't drawing
        if (!gameState.map) console.warn('No map data');
        if (!gameState.mapImage) console.warn('No map image');
        if (!gameState.mapCanvas) console.warn('No map canvas');
      }

      // Draw player (only for students)
      if (!isTeacher) {
        drawPlayer(ctx, gameState);
      }

      // Draw other players
      drawOtherPlayers(ctx, gameState);

      // Draw spectator mode text for teachers
      if (isTeacher) {
        ctx.fillStyle = 'white';
        ctx.font = 'bold 32px Arial';
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 4;
        ctx.strokeText('SPECTATOR MODE', canvas.width / 2 - 150, 50);
        ctx.fillText('SPECTATOR MODE', canvas.width / 2 - 150, 50);
        
        ctx.font = '18px Arial';
        ctx.strokeText('You are watching the game', canvas.width / 2 - 120, 100);
        ctx.fillText('You are watching the game', canvas.width / 2 - 120, 100);
      }

      // Schedule next frame and store reference for pause/resume
      gameLoopRef.current = requestAnimationFrame(gameLoop);
    };

    // Draw map
    const drawMap = (ctx, state, canvasElement) => {
      if (!state.mapCanvas) {
        console.warn('Map canvas not available in drawMap');
        return;
      }

      const dpr = state.dpr;
      const canvasWidth = canvasElement.width / dpr;
      const canvasHeight = canvasElement.height / dpr;
      
      // Save current transform
      ctx.save();
      
      // Reset transform to draw in device pixels
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      
      if (isTeacher) {
        // Teachers: draw entire map scaled to fit screen
        // Source: entire mapCanvas (device pixels)
        // Destination: entire canvas (device pixels)
        ctx.drawImage(
          state.mapCanvas,
          0, 0, // Source position (start of map)
          state.mapCanvas.width, state.mapCanvas.height, // Source size (entire map in device pixels)
          0, 0, // Destination position
          canvasElement.width, canvasElement.height // Destination size (entire canvas in device pixels)
        );
      } else {
        // Students: draw map with camera offset
        // Map canvas uses device pixels, so multiply camera position by dpr
        const sourceX = state.camera.x * dpr;
        const sourceY = state.camera.y * dpr;
        const sourceWidth = canvasWidth * dpr;
        const sourceHeight = canvasHeight * dpr;
        
        // Clamp source coordinates to map bounds
        const mapCanvasWidth = state.mapCanvas.width;
        const mapCanvasHeight = state.mapCanvas.height;
        const clampedSourceX = Math.max(0, Math.min(sourceX, mapCanvasWidth - sourceWidth));
        const clampedSourceY = Math.max(0, Math.min(sourceY, mapCanvasHeight - sourceHeight));
        const clampedSourceWidth = Math.min(sourceWidth, mapCanvasWidth - clampedSourceX);
        const clampedSourceHeight = Math.min(sourceHeight, mapCanvasHeight - clampedSourceY);
        
        ctx.drawImage(
          state.mapCanvas,
          clampedSourceX, clampedSourceY, // Source position in device pixels
          clampedSourceWidth, clampedSourceHeight, // Source size in device pixels
          0, 0, // Destination position
          canvasElement.width, canvasElement.height // Destination size in device pixels
        );
      }
      
      // Restore transform
      ctx.restore();
    };


    const boxesOverlap = (a, b) => {
      return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
      );
    };

    // Function to draw question objects on the canvas
    // For students: objects are already part of the map, no need to draw separately
    // For teachers: show visual indicators where questions are assigned
    const drawQuestionObjects = (ctx, state) => {
      if (!isTeacher) {
        // For students: objects are already part of the map, no need to draw
        return;
      }
      
      if (!state.interactables || state.interactables.length === 0) {
        // Only log once per second to avoid spam
        if (!drawQuestionObjects.lastLog || Date.now() - drawQuestionObjects.lastLog > 1000) {
          console.log('⚠️ No interactables to draw for teacher');
          drawQuestionObjects.lastLog = Date.now();
        }
        return;
      }
      
      if (!state.map) {
        console.warn('No map data for drawing question objects');
        return;
      }
      
      const mapPixelWidth = state.map.width * state.map.tilewidth * state.mapScale;
      const mapPixelHeight = state.map.height * state.map.tileheight * state.mapScale;
      
      // Reset transform to draw in device pixels (same as map drawing)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      
      let drawnCount = 0;
      state.interactables.forEach((obj, index) => {
        if (obj.triggered) return; // Don't draw triggered objects
        
        // For teachers: scale positions to match full map view (spectator mode)
        // Map is drawn scaled to fit canvas, so we need to scale object positions the same way
        const drawX = (obj.x / mapPixelWidth) * ctx.canvas.width;
        const drawY = (obj.y / mapPixelHeight) * ctx.canvas.height;
        const drawWidth = Math.max(20, (obj.width / mapPixelWidth) * ctx.canvas.width);
        const drawHeight = Math.max(20, (obj.height / mapPixelHeight) * ctx.canvas.height);
        
        // Skip if outside canvas bounds
        if (drawX < -50 || drawY < -50 || drawX > ctx.canvas.width + 50 || drawY > ctx.canvas.height + 50) {
          return;
        }
        
        // Draw visual indicator for teachers to see question locations
        // Draw pulsing glow effect
        const time = Date.now() / 1000;
        const pulse = (Math.sin(time * 2) + 1) / 2; // 0 to 1
        const glowSize = Math.max(drawWidth, drawHeight) * 1.5 + (pulse * 20);
        const centerX = drawX + drawWidth / 2;
        const centerY = drawY + drawHeight / 2;
        
        // Outer glow
        const gradient = ctx.createRadialGradient(
          centerX, centerY, 0,
          centerX, centerY, glowSize
        );
        gradient.addColorStop(0, 'rgba(255, 215, 0, 0.9)'); // Gold center
        gradient.addColorStop(0.5, 'rgba(255, 215, 0, 0.5)'); // Fading gold
        gradient.addColorStop(1, 'rgba(255, 215, 0, 0)'); // Transparent
        
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(centerX, centerY, glowSize, 0, Math.PI * 2);
        ctx.fill();
        
        // Draw border circle
        ctx.strokeStyle = '#FFD700';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(centerX, centerY, Math.max(drawWidth, drawHeight) / 2 + 5, 0, Math.PI * 2);
        ctx.stroke();
        
        // Draw question mark icon
        ctx.fillStyle = '#FFD700'; // Gold color
        ctx.font = `bold ${Math.max(24, Math.max(drawWidth, drawHeight) * 0.7)}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 4;
        ctx.fillText('?', centerX, centerY);
        
        drawnCount++;
        
        // Debug: log first object position (only once)
        if (index === 0 && (!drawQuestionObjects.firstDrawn || Date.now() - drawQuestionObjects.firstDrawn > 2000)) {
          console.log('📍 Drawing question indicators:', {
            totalInteractables: state.interactables.length,
            firstObject: {
              objX: obj.x,
              objY: obj.y,
              drawX,
              drawY,
              centerX,
              centerY,
              canvasSize: { width: ctx.canvas.width, height: ctx.canvas.height },
              mapSize: { width: mapPixelWidth, height: mapPixelHeight }
            }
          });
          drawQuestionObjects.firstDrawn = Date.now();
        }
      });
      
      if (drawnCount > 0 && (!drawQuestionObjects.lastDrawnLog || Date.now() - drawQuestionObjects.lastDrawnLog > 2000)) {
        console.log(`✅ Drawn ${drawnCount} question indicators for teacher`);
        drawQuestionObjects.lastDrawnLog = Date.now();
      }
      
      ctx.restore();
    };

    const isCollidingWithMap = (state, x, y, width, height) => {
      if (
        !state.map ||
        !state.collidableLayers ||
        state.collidableLayers.length === 0
      ) {
        return false;
      }

      const tileWidth = state.map.tilewidth * state.mapScale;
      const tileHeight = state.map.tileheight * state.mapScale;
      const left = Math.floor((x - width / 2) / tileWidth);
      const right = Math.floor((x + width / 2 - 1) / tileWidth);
      const top = Math.floor((y - height / 2) / tileHeight);
      const bottom = Math.floor((y + height / 2 - 1) / tileHeight);

      for (let ty = top; ty <= bottom; ty++) {
        for (let tx = left; tx <= right; tx++) {
          if (tx < 0 || ty < 0) return true;
          if (tx >= state.map.width || ty >= state.map.height) return true;

          for (const layer of state.collidableLayers) {
            const layerWidth = layer.width || state.map.width;
            const layerHeight = layer.height || state.map.height;
            if (tx >= layerWidth || ty >= layerHeight) continue;
            const tileIndex = ty * layerWidth + tx;
            const value = layer.data?.[tileIndex];
            if (value && value !== 0) {
              return true;
            }
          }
        }
      }

      return false;
    };

    // Update player
    const updatePlayer = (state, deltaTime) => {
    const player = state.player;
    player.velocityX = 0;
    player.velocityY = 0;
    let isMoving = false;

    if (questionLockRef.current) {
      return;
    }

    // LEFT
    if (state.keys['a']) {
      player.velocityX = -player.speed;
      isMoving = true;
      player.facingDirection = 'left';
    }

    // RIGHT
    if (state.keys['d']) {
      player.velocityX = player.speed;
      isMoving = true;
      player.facingDirection = 'right';
    }

    // UP
    if (state.keys['w']) {
      player.velocityY = -player.speed;
      isMoving = true;
      player.facingDirection = 'up';
    }

    // DOWN
    if (state.keys['s']) {
      player.velocityY = player.speed;
      isMoving = true;
      player.facingDirection = 'down';
    }

    // Move with collision detection
    const attemptedX = player.x + player.velocityX * deltaTime;
    const attemptedY = player.y + player.velocityY * deltaTime;

    let newX = player.x;
    let newY = player.y;

    if (!isCollidingWithMap(state, attemptedX, player.y, player.width, player.height)) {
      newX = attemptedX;
    } else {
      player.velocityX = 0;
    }

    if (!isCollidingWithMap(state, newX, attemptedY, player.width, player.height)) {
      newY = attemptedY;
    } else {
      player.velocityY = 0;
    }

    player.x = newX;
    player.y = newY;

    // Keep player in bounds (use map bounds with zoom)
    if (state.map) {
      const mapWidth = state.map.width * state.map.tilewidth * state.mapScale;
      const mapHeight = state.map.height * state.map.tileheight * state.mapScale;
      player.x = Math.max(player.width / 2, Math.min(mapWidth - player.width / 2, player.x));
      player.y = Math.max(player.height / 2, Math.min(mapHeight - player.height / 2, player.y));
    } else {
      // Fallback to canvas bounds if map not loaded
      player.x = Math.max(player.width / 2, Math.min(canvas.width - player.width / 2, player.x));
      player.y = Math.max(player.height / 2, Math.min(canvas.height - player.height / 2, player.y));
    }

    if (!isTeacher && state.interactables && state.interactables.length && !questionLockRef.current) {
      const playerBounds = {
        x: player.x - player.width / 2,
        y: player.y - player.height / 2,
        width: player.width,
        height: player.height
      };

      const collided = state.interactables.find(
        (obj) =>
          !obj.triggered &&
          obj.width > 0 &&
          obj.height > 0 &&
          boxesOverlap(playerBounds, obj)
      );

      if (collided) {
        playSound('interact');
        collided.triggered = true;
        const questions = quizData?.questions || [];
        if (questions.length > 0) {
          // Use questionIndex if available (for random objects), otherwise use nextQuestionIndex
          let questionIndex;
          if (collided.questionIndex !== undefined) {
            questionIndex = collided.questionIndex;
          } else {
            questionIndex = state.nextQuestionIndex % questions.length;
            state.nextQuestionIndex = (state.nextQuestionIndex + 1) % questions.length;
          }
          const nextQuestion = questions[questionIndex];
          openQuestionModal(nextQuestion);
        } else {
          console.warn('No quiz questions available to display.');
        }
      }
    }

    // Animation timing (optimized for 60fps)
    player.animationFrame += deltaTime;

    if (isMoving) {
      player.direction = 'run';
      player.sprite = player.runSprite;

      // Run animation: 6 frames at ~10fps = 0.1s per frame, or 6 frames per second
      // At 60fps: 0.1s = 6 frames, so update every 6 game frames
      if (player.animationFrame >= 0.1) {
        player.currentFrame = (player.currentFrame + 1) % 6;
        player.animationFrame = 0;
      }
    } else {
      player.direction = 'idle';
      player.sprite = player.idleSprite;

      // Idle animation: 4 frames at ~6.67fps = 0.15s per frame
      // At 60fps: 0.15s = 9 frames, so update every 9 game frames
      if (player.animationFrame >= 0.15) {
        player.currentFrame = (player.currentFrame + 1) % 4;
        player.animationFrame = 0;
      }
    }

    // Send position updates (throttled) and always send direction/animation updates
    const now = performance.now();
    
    // Always send direction and animation frame updates (even when not moving)
    // This ensures teachers see the correct idle animation when students stop
    if (now - state.lastPositionUpdate > 100) {
      websocketService.sendPlayerMove({
        quizId,
        position: { x: player.x, y: player.y },
        direction: player.direction,
        facingDirection: player.facingDirection,
        currentFrame: player.currentFrame
      });
      state.lastPositionUpdate = now;
    }
  };


    // Draw player
    const drawPlayer = (ctx, state) => {
    const player = state.player;
    if (!player.sprite) return;

    const frameWidth = 16;
    const frameHeight = 32;

    // frame offset based on direction
    const offset = DIRECTION_OFFSETS[player.facingDirection] || 0;

    const sourceX = (player.currentFrame + offset) * frameWidth;
    const sourceY = 0;

    const destWidth = frameWidth * 2;
    const destHeight = frameHeight * 2;

    // Apply camera offset to player position
    const drawX = player.x - state.camera.x - destWidth / 2;
    const drawY = player.y - state.camera.y - destHeight / 2;

    // Get current player's name - try multiple sources
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const currentUserId = currentUser.id || currentUser._id;
    
    let playerName = 'Player';
    
    // First, try to get from players array (most reliable, has full name from API)
    // Use improved ID matching to find current player
    const playerData = playersRef.current.find(p => {
      const pId = String(p.id || p._id || p.userId || '');
      const userId = String(currentUserId || '');
      return pId === userId && pId !== '';
    });
    if (playerData) {
      if (playerData.firstname && playerData.lastname) {
        playerName = `${playerData.firstname} ${playerData.lastname}`;
      } else if (playerData.firstname) {
        playerName = playerData.firstname;
      } else if (playerData.username) {
        playerName = playerData.username;
      }
    } else {
      // Fallback to localStorage user object (handle both camelCase and lowercase)
      const firstName = currentUser.firstName || currentUser.firstname;
      const lastName = currentUser.lastName || currentUser.lastname;
      if (firstName && lastName) {
        playerName = `${firstName} ${lastName}`;
      } else if (firstName) {
        playerName = firstName;
      } else if (currentUser.username) {
        playerName = currentUser.username;
      }
    }

    // Draw player name above sprite
    ctx.save();
    ctx.font = 'bold 14px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    
    // Draw text with stroke for visibility
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 3;
    ctx.strokeText(playerName, drawX + destWidth / 2, drawY - 5);
    
    ctx.fillStyle = 'white';
    ctx.fillText(playerName, drawX + destWidth / 2, drawY - 5);
    ctx.restore();

    ctx.drawImage(
      player.sprite,
      sourceX,
      sourceY,
      frameWidth,
      frameHeight,
      drawX,
      drawY,
      destWidth,
      destHeight
    );
  };

    // Draw other players
    const drawOtherPlayers = (ctx, state) => {
      Object.values(state.otherPlayers).forEach((otherPlayer) => {
        let drawX, drawY;
        
        if (isTeacher) {
          // For teachers: scale player positions to match full map view
          const dpr = state.dpr;
          const canvasWidth = canvas.width / dpr;
          const canvasHeight = canvas.height / dpr;
          
          if (state.map) {
            const mapPixelWidth = state.map.width * state.map.tilewidth * state.mapScale;
            const mapPixelHeight = state.map.height * state.map.tileheight * state.mapScale;
            
            // Scale player position from map coordinates to screen coordinates
            drawX = (otherPlayer.x / mapPixelWidth) * canvasWidth;
            drawY = (otherPlayer.y / mapPixelHeight) * canvasHeight;
          } else {
            drawX = otherPlayer.x;
            drawY = otherPlayer.y;
          }
        } else {
          // For students: apply camera offset to other player positions
          drawX = otherPlayer.x - state.camera.x;
          drawY = otherPlayer.y - state.camera.y;
        }
        
        // Get player name - prioritize playersRef for spectator view
        let playerName = 'Player';
        
        // First, try to find player name from players ref (most reliable source)
        // Try multiple ID matching strategies to ensure we find the player
        const playerData = playersRef.current.find(p => {
          const pId = String(p.id || p._id || p.userId || '');
          const otherId = String(otherPlayer.userId || otherPlayer.id || otherPlayer._id || '');
          return pId === otherId && pId !== '';
        });
        
        if (playerData) {
          // Found player data - use it and update otherPlayer
          if (playerData.firstname && playerData.lastname) {
            playerName = `${playerData.firstname} ${playerData.lastname}`;
            // Store it in otherPlayer for future use
            otherPlayer.firstname = playerData.firstname;
            otherPlayer.lastname = playerData.lastname;
            otherPlayer.username = playerData.username;
          } else if (playerData.firstname) {
            playerName = playerData.firstname;
            otherPlayer.firstname = playerData.firstname;
            otherPlayer.username = playerData.username;
          } else if (playerData.username) {
            playerName = playerData.username;
            otherPlayer.username = playerData.username;
          }
        } else if (otherPlayer.firstname && otherPlayer.lastname) {
          // Fallback to stored name in otherPlayer
          playerName = `${otherPlayer.firstname} ${otherPlayer.lastname}`;
        } else if (otherPlayer.firstname) {
          playerName = otherPlayer.firstname;
        } else if (otherPlayer.username) {
          playerName = otherPlayer.username;
        }
        
        // If we still don't have a name, try to update from playersRef one more time
        // This handles cases where player data arrives after position updates
        if (playerName === 'Player' && playersRef.current && playersRef.current.length > 0) {
          // Try all possible ID combinations
          const latePlayerData = playersRef.current.find(p => {
            const pId = String(p.id || p._id || p.userId || '');
            const otherId = String(otherPlayer.userId || otherPlayer.id || otherPlayer._id || '');
            return pId === otherId && pId !== '';
          });
          if (latePlayerData) {
            if (latePlayerData.firstname && latePlayerData.lastname) {
              playerName = `${latePlayerData.firstname} ${latePlayerData.lastname}`;
              otherPlayer.firstname = latePlayerData.firstname;
              otherPlayer.lastname = latePlayerData.lastname;
              otherPlayer.username = latePlayerData.username;
            } else if (latePlayerData.firstname) {
              playerName = latePlayerData.firstname;
              otherPlayer.firstname = latePlayerData.firstname;
              otherPlayer.username = latePlayerData.username;
            } else if (latePlayerData.username) {
              playerName = latePlayerData.username;
              otherPlayer.username = latePlayerData.username;
            }
          }
        }
        
        // Use character sprites if available
        if (state.idleSprite && state.runSprite) {
          const frameWidth = 16;
          const frameHeight = 32;
          
          // Determine which sprite to use based on direction
          // Default to idle if direction is not set or is 'idle'
          const playerDirection = otherPlayer.direction || 'idle';
          const sprite = playerDirection === 'run' ? state.runSprite : state.idleSprite;
          
          // Use the synced currentFrame directly from the player
          let currentFrame = otherPlayer.currentFrame;
          if (currentFrame === undefined || currentFrame === null) {
            currentFrame = 0;
          }
          
          // Calculate frame offset based on facing direction
          const facingDir = otherPlayer.facingDirection || 'down';
          const offset = DIRECTION_OFFSETS[facingDir] || 0;
          
          const sourceX = (currentFrame + offset) * frameWidth;
          const sourceY = 0;
          
          const destWidth = frameWidth * 2;
          const destHeight = frameHeight * 2;
          
          // Draw player name above sprite
          ctx.save();
          ctx.font = 'bold 14px Arial';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          
          // Draw text with stroke for visibility
          ctx.strokeStyle = 'black';
          ctx.lineWidth = 3;
          ctx.strokeText(playerName, drawX, drawY - destHeight / 2 - 5);
          
          ctx.fillStyle = 'white';
          ctx.fillText(playerName, drawX, drawY - destHeight / 2 - 5);
          ctx.restore();
          
          // Draw the sprite
          ctx.drawImage(
            sprite,
            sourceX,
            sourceY,
            frameWidth,
            frameHeight,
            drawX - destWidth / 2,
            drawY - destHeight / 2,
            destWidth,
            destHeight
          );
        } else {
          // Fallback to rectangle if sprites not loaded
          // Draw player name above rectangle
          ctx.save();
          ctx.font = 'bold 14px Arial';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          
          ctx.strokeStyle = 'black';
          ctx.lineWidth = 3;
          ctx.strokeText(playerName, drawX, drawY - otherPlayer.height / 2 - 5);
          
          ctx.fillStyle = 'white';
          ctx.fillText(playerName, drawX, drawY - otherPlayer.height / 2 - 5);
          ctx.restore();
          
          ctx.fillStyle = '#4ECDC4';
          ctx.fillRect(
            drawX - otherPlayer.width / 2,
            drawY - otherPlayer.height / 2,
            otherPlayer.width,
            otherPlayer.height
          );
        }
      });
    };


    // Start game loop with fixed timestep
    gameState.lastTime = null; // Will be set on first frame
    gameState.accumulator = 0;
    gameLoopRef.current = requestAnimationFrame(gameLoop);

    // Cleanup
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', updateCanvasSize);
      if (gameLoopRef.current) {
        cancelAnimationFrame(gameLoopRef.current);
      }
      stopBackgroundMusic();
      websocketService.off('game-state-updated');
      websocketService.disconnect();
    };
  }, [quizId, navigate, isTeacher, isStudent, quizData, loading, openQuestionModal, initAudioContext, playSound, startBackgroundMusic, stopBackgroundMusic]);

  // Timer countdown effect
  useEffect(() => {
    if (timeRemaining <= 0 || !gameReady || isPaused) return;

    const timer = setTimeout(() => {
      setTimeRemaining(prev => Math.max(prev - 1, 0));
    }, 1000);

    return () => clearTimeout(timer);
  }, [gameReady, isPaused, timeRemaining]);

  // Format time as MM:SS
  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Handle pause (teacher only)
  const handlePause = () => {
    if (!isTeacher) return;
    
    const newPauseState = !isPaused;
    setIsPaused(newPauseState);
    
    // Send pause/resume event to all players
    websocketService.sendGameState({
      quizId,
      gameState: { status: newPauseState ? 'paused' : 'resumed' }
    });
  };

  // Handle resume
  const handleResume = () => {
    setIsPaused(false);
    
    // Send resume event to all players
    websocketService.sendGameState({
      quizId,
      gameState: { status: 'resumed' }
    });
  };

  const handleExit = async () => {
    if (quizId) {
      websocketService.leaveQuizRoom(quizId);
    }
    websocketService.disconnect();
    
    // For students, navigate back to lobby
    if (isStudent) {
      // Navigate directly to lobby - students should remain in lobby when leaving game
      navigate(`/lobby/${quizId}`);
    } else {
      // For teachers, go back
      navigate(-1);
    }
  };

  return (
    <div className="phaser-game-wrapper">
      {/* Health Bar (Students only) - Top Left */}
      {isStudent && gameReady && (
        <div
          style={{
            position: 'fixed',
            top: 'clamp(10px, 2vh, 24px)',
            left: 'clamp(12px, 2vw, 24px)',
            zIndex: 1000,
            width: 'clamp(200px, 25vw, 300px)',
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            borderRadius: 'clamp(6px, 1vw, 12px)',
            padding: 'clamp(8px, 1.5vw, 12px)',
            boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
            border: '2px solid rgba(255, 255, 255, 0.3)'
          }}
        >
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'clamp(8px, 1.5vw, 12px)',
            marginBottom: 'clamp(4px, 0.8vw, 8px)'
          }}>
            <span style={{
              fontSize: 'clamp(12px, 2.5vw, 16px)',
              fontWeight: 'bold',
              color: 'white',
              whiteSpace: 'nowrap'
            }}>
              HEALTH
            </span>
            <span style={{
              fontSize: 'clamp(12px, 2.5vw, 16px)',
              fontWeight: 'bold',
              color: health > 60 ? '#4CAF50' : health > 30 ? '#ff9800' : '#f44336',
              minWidth: 'clamp(40px, 8vw, 60px)',
              textAlign: 'right'
            }}>
              {health}%
            </span>
          </div>
          <div style={{
            width: '100%',
            height: 'clamp(20px, 3vh, 28px)',
            backgroundColor: 'rgba(255, 255, 255, 0.2)',
            borderRadius: 'clamp(4px, 0.7vw, 8px)',
            overflow: 'hidden',
            border: '2px solid rgba(255, 255, 255, 0.3)',
            position: 'relative'
          }}>
            <div
              style={{
                width: `${Math.max(0, Math.min(100, health))}%`,
                height: '100%',
                backgroundColor: health > 60 ? '#4CAF50' : health > 30 ? '#ff9800' : '#f44336',
                transition: 'width 0.3s ease, background-color 0.3s ease',
                borderRadius: 'clamp(2px, 0.5vw, 6px)',
                boxShadow: health > 0 ? 'inset 0 2px 4px rgba(0,0,0,0.2)' : 'none'
              }}
            />
            {health <= 0 && (
              <div style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                fontSize: 'clamp(10px, 2vw, 14px)',
                fontWeight: 'bold',
                color: '#fff',
                textShadow: '0 0 4px rgba(0,0,0,0.8)'
              }}>
                DEAD
              </div>
            )}
          </div>
        </div>
      )}

      {/* Timer in top center */}
      {gameReady && timeRemaining > 0 && (
        <div
          style={{
            position: 'fixed',
            top: 'clamp(10px, 2vh, 24px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1000,
            padding: 'clamp(8px, 1.5vw, 16px) clamp(16px, 3vw, 28px)',
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            color: 'white',
            borderRadius: 'clamp(6px, 1vw, 12px)',
            fontSize: 'clamp(16px, 4vw, 28px)',
            fontWeight: 'bold',
            fontFamily: 'monospace',
            boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
            border: '2px solid white',
            minWidth: 'clamp(120px, 35vw, 240px)',
            textAlign: 'center'
          }}
        >
          {formatTime(timeRemaining)}
        </div>
      )}
      
      {/* Pause button (teacher only) and Leave Game button in top right */}
      <div style={{
        position: 'fixed',
        top: 'clamp(12px, 2vh, 24px)',
        right: 'clamp(12px, 2vw, 24px)',
        zIndex: 1000,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(8px, 1.5vw, 14px)',
        alignItems: 'center',
        justifyContent: 'flex-end',
        maxWidth: '90vw'
      }}>
        {isTeacher && (
          <button 
            onClick={handlePause}
            style={{
              padding: 'clamp(8px, 1.5vw, 14px) clamp(14px, 2.5vw, 22px)',
              backgroundColor: isPaused ? '#ff9800' : '#2196F3',
              color: 'white',
              border: 'none',
              borderRadius: 'clamp(4px, 0.7vw, 8px)',
              cursor: 'pointer',
              fontSize: 'clamp(12px, 3vw, 16px)',
              fontWeight: 'bold',
              transition: 'background-color 0.3s',
              boxShadow: '0 2px 4px rgba(0,0,0,0.3)'
            }}
            onMouseEnter={(e) => e.target.style.backgroundColor = isPaused ? '#f57c00' : '#1976D2'}
            onMouseLeave={(e) => e.target.style.backgroundColor = isPaused ? '#ff9800' : '#2196F3'}
          >
            {isPaused ? 'RESUME' : 'PAUSE'}
          </button>
        )}
        <button 
          className="leave-game-btn" 
          onClick={handleExit}
          style={{
            padding: 'clamp(8px, 1.5vw, 14px) clamp(16px, 3vw, 24px)',
            backgroundColor: '#f44336',
            color: 'white',
            border: 'none',
            borderRadius: 'clamp(4px, 0.7vw, 8px)',
            cursor: 'pointer',
            fontSize: 'clamp(12px, 3vw, 16px)',
            fontWeight: 'bold',
            transition: 'background-color 0.3s',
            boxShadow: '0 2px 4px rgba(0,0,0,0.3)'
          }}
          onMouseEnter={(e) => e.target.style.backgroundColor = '#d32f2f'}
          onMouseLeave={(e) => e.target.style.backgroundColor = '#f44336'}
        >
          Leave Game
        </button>
      </div>

      {/* Pause message in center when paused */}
      {isPaused && (
        <div style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 2000,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 'clamp(12px, 3vh, 24px)',
          width: 'min(90vw, 500px)'
        }}>
          <div style={{
            width: '100%',
            padding: 'clamp(16px, 3vw, 28px)',
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            color: 'white',
            borderRadius: '12px',
            fontSize: 'clamp(20px, 5vw, 32px)',
            fontWeight: 'bold',
            textAlign: 'center',
            boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
            border: '3px solid white'
          }}>
            GAME PAUSED
          </div>
          {isTeacher ? (
            <button
              onClick={handleResume}
              style={{
                width: '100%',
                padding: 'clamp(12px, 2.5vw, 20px)',
                backgroundColor: '#4CAF50',
                color: 'white',
                border: 'none',
                borderRadius: '10px',
                cursor: 'pointer',
                fontSize: 'clamp(16px, 4vw, 24px)',
                fontWeight: 'bold',
                transition: 'background-color 0.3s',
                boxShadow: '0 4px 8px rgba(0,0,0,0.3)'
              }}
              onMouseEnter={(e) => e.target.style.backgroundColor = '#45a049'}
              onMouseLeave={(e) => e.target.style.backgroundColor = '#4CAF50'}
            >
              RESUME
            </button>
          ) : (
            <div style={{
              padding: 'clamp(12px, 2.5vw, 20px)',
              backgroundColor: 'rgba(255, 152, 0, 0.9)',
              color: 'white',
              borderRadius: '8px',
              fontSize: 'clamp(14px, 3.5vw, 20px)',
              fontWeight: 'bold',
              textAlign: 'center',
              boxShadow: '0 4px 8px rgba(0,0,0,0.3)'
            }}>
              The game is being paused by the teacher
            </div>
          )}
        </div>
      )}
      <div className="phaser-game-container">
        {loading && <div className="loading">Loading quiz data...</div>}
        {!loading && !gameReady && <div className="loading">Loading game...</div>}
        <canvas
          ref={canvasRef}
          style={{
            width: '100vw',
            height: '100vh',
            display: gameReady ? 'block' : 'none',
            margin: 0,
            padding: 0
          }}
        />
      </div>

      {activeQuestion && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100vh',
            backgroundColor: 'rgba(0,0,0,0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 3000,
            padding: 'clamp(12px, 4vw, 30px)'
          }}
        >
          <div
            style={{
              width: 'min(600px, 92vw)',
              maxHeight: '90vh',
              backgroundColor: '#ffffff',
              borderRadius: '12px',
              padding: 'clamp(16px, 4vw, 28px)',
              boxShadow: '0 10px 30px rgba(0,0,0,0.4)',
              overflowY: 'auto'
            }}
          >
            <h2 style={{ marginTop: 0, fontSize: 'clamp(18px, 5vw, 26px)' }}>Quiz Question</h2>
            <p style={{ fontSize: 'clamp(16px, 4vw, 20px)', fontWeight: 'bold' }}>{activeQuestion.questionText}</p>

            {renderQuestionControls()}

            {questionFeedback && (
              <div
                style={{
                  marginTop: '20px',
                  padding: '12px',
                  borderRadius: '8px',
                  backgroundColor: questionFeedback === 'correct' ? '#e8f5e9' : '#ffebee',
                  color: questionFeedback === 'correct' ? '#2e7d32' : '#c62828',
                  fontWeight: 'bold'
                }}
              >
                {questionFeedback === 'correct'
                  ? 'Correct! Great job.'
                  : `Incorrect. Correct answer: ${activeQuestion.correctAnswer}`}
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '24px' }}>
              {!questionFeedback ? (
                <button
                  type="button"
                  onClick={handleSubmitAnswer}
                  disabled={
                    (activeQuestion.questionType === 'fill_in_the_blank'
                      ? selectedAnswer.trim().length === 0
                      : !selectedAnswer)
                  }
                  style={{
                    padding: 'clamp(10px, 2.5vw, 16px) clamp(18px, 3.5vw, 28px)',
                    border: 'none',
                    borderRadius: '8px',
                    backgroundColor:
                      (activeQuestion.questionType === 'fill_in_the_blank'
                        ? selectedAnswer.trim().length === 0
                        : !selectedAnswer)
                        ? '#b0bec5'
                        : '#4CAF50',
                    color: '#fff',
                    fontSize: 'clamp(14px, 4vw, 18px)',
                    cursor:
                      (activeQuestion.questionType === 'fill_in_the_blank'
                        ? selectedAnswer.trim().length === 0
                        : !selectedAnswer)
                        ? 'not-allowed'
                        : 'pointer'
                  }}
                >
                  Submit Answer
                </button>
              ) : (
                <button
                  type="button"
                  onClick={closeQuestionModal}
                  style={{
                    padding: 'clamp(10px, 2.5vw, 16px) clamp(18px, 3.5vw, 28px)',
                    border: 'none',
                    borderRadius: '8px',
                    backgroundColor: '#1976d2',
                    color: '#fff',
                    fontSize: 'clamp(14px, 4vw, 18px)',
                    cursor: 'pointer'
                  }}
                >
                  Continue
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Game;

