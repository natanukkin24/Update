// controllers/lobbyController.js
const Lobby = require("../models/Lobby");
const Quiz = require("../models/Quiz");
const Student = require("../models/Student");
const mongoose = require("mongoose");

// Get available quizzes for a class (for students)
exports.getAvailableQuizzes = async (req, res) => {
  try {
    const { classId } = req.params;
    const studentId = req.user.id;

    if (!classId) {
      return res.status(400).json({ message: "Class ID is required" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(classId)) {
      return res.status(400).json({ message: "Invalid class ID format" });
    }

    // Find all quizzes for this class
    const quizzes = await Quiz.find({ classId }).populate("createdBy", "firstname lastname");

    // Get all lobbies for these quizzes
    const quizIds = quizzes.map(q => q._id);
    const lobbies = await Lobby.find({ quizId: { $in: quizIds } }).populate("players.studentId", "firstname lastname username avatar");

    // Create a map of quizId to lobby
    const lobbyMap = {};
    lobbies.forEach(lobby => {
      lobbyMap[lobby.quizId.toString()] = lobby;
    });

    // Format response with lobby information
    const availableQuizzes = quizzes.map(quiz => {
      const lobby = lobbyMap[quiz._id.toString()];
      const isJoined = lobby && lobby.players.some(p => p.studentId._id.toString() === studentId);

      return {
        _id: quiz._id,
        title: quiz.title,
        description: quiz.description,
        difficulty: quiz.difficulty,
        status: lobby ? lobby.status : "waiting",
        playerCount: lobby ? lobby.players.length : 0,
        isJoined: !!isJoined,
        map: quiz.map,
        mode: quiz.mode,
        createdAt: quiz.createdAt
      };
    });

    res.status(200).json({ quizzes: availableQuizzes });
  } catch (error) {
    console.error("Error fetching available quizzes:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Join lobby (for students)
exports.joinLobby = async (req, res) => {
  try {
    const { quizId } = req.params;
    const studentId = req.user.id;

    if (!quizId) {
      return res.status(400).json({ message: "Quiz ID is required" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(quizId)) {
      return res.status(400).json({ message: "Invalid quiz ID format" });
    }

    // Find the quiz
    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({ message: "Quiz not found" });
    }

    // Find lobby - do NOT create if it doesn't exist
    // If lobby doesn't exist, it means the game hasn't been set up yet
    let lobby = await Lobby.findOne({ quizId });
    
    if (!lobby) {
      // Only create a new lobby if we're sure the game hasn't started
      // For safety, we'll create it with waiting status
      lobby = new Lobby({
        quizId: quiz._id,
        classId: quiz.classId,
        players: [],
        status: "waiting"
      });
      // Save immediately so status check works correctly
      await lobby.save();
    }

    // Check if lobby status allows joining (only allow if waiting)
    // This check must come BEFORE checking if already joined to prevent rejoining after game starts
    // Explicitly check for starting and in_progress to prevent joining
    if (lobby.status !== "waiting") {
      const statusMessage = lobby.status === "starting" || lobby.status === "in_progress" 
        ? "Game has already started. Cannot join." 
        : `Cannot join lobby. Game is ${lobby.status}.`;
      return res.status(400).json({ 
        message: statusMessage
      });
    }

    // Check if student is already in lobby (only allow if game is still waiting)
    const alreadyJoined = lobby.players.some(
      p => p.studentId.toString() === studentId
    );

    if (alreadyJoined) {
      // Refresh lobby from database to get latest status
      lobby = await Lobby.findById(lobby._id);
      
      // Double-check status even for already joined players
      if (lobby.status !== "waiting") {
        const statusMessage = lobby.status === "starting" || lobby.status === "in_progress" 
          ? "Game has already started. Cannot rejoin lobby." 
          : `Cannot rejoin lobby. Game is ${lobby.status}.`;
        return res.status(400).json({ 
          message: statusMessage
        });
      }
      
      // Update joinedAt timestamp to indicate they're still active
      const playerIndex = lobby.players.findIndex(
        p => p.studentId.toString() === studentId
      );
      if (playerIndex !== -1) {
        lobby.players[playerIndex].joinedAt = new Date();
        await lobby.save();
      }
      
      // Populate and return current lobby state
      await lobby.populate("players.studentId", "firstname lastname username avatar");
      return res.status(200).json({ 
        message: "Already in lobby",
        lobby: lobby
      });
    }

    // Final check: Refresh lobby from database right before adding player
    // This prevents race conditions where status might have changed
    lobby = await Lobby.findById(lobby._id);
    if (lobby.status !== "waiting") {
      const statusMessage = lobby.status === "starting" || lobby.status === "in_progress" 
        ? "Game has already started. Cannot join." 
        : `Cannot join lobby. Game is ${lobby.status}.`;
      return res.status(400).json({ 
        message: statusMessage
      });
    }

    // Add student to lobby
    lobby.players.push({
      studentId: studentId,
      joinedAt: new Date()
    });

    await lobby.save();

    // Populate player data
    await lobby.populate("players.studentId", "firstname lastname username avatar");

    // Emit WebSocket event to notify all clients in the quiz room
    try {
      const serverModule = require('../server');
      const io = serverModule.io;
      if (io) {
        const studentData = await Student.findById(studentId).select("firstname lastname username avatar");
        io.to(`quiz-${quizId}`).emit('player-joined-lobby', {
          quizId: quizId.toString(),
          player: {
            id: studentId,
            _id: studentId,
            firstname: studentData?.firstname,
            lastname: studentData?.lastname,
            username: studentData?.username,
            avatar: studentData?.avatar
          },
          playerCount: lobby.players.length
        });
      }
    } catch (error) {
      console.error("Error emitting WebSocket event (player-joined-lobby):", error);
      // Continue even if WebSocket fails
    }

    res.status(200).json({ 
      message: "Joined lobby successfully",
      lobby: lobby
    });
  } catch (error) {
    console.error("Error joining lobby:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Get lobby players (for students)
exports.getLobbyPlayers = async (req, res) => {
  try {
    const { quizId } = req.params;

    if (!quizId) {
      return res.status(400).json({ message: "Quiz ID is required" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(quizId)) {
      return res.status(400).json({ message: "Invalid quiz ID format" });
    }

    const lobby = await Lobby.findOne({ quizId })
      .populate("players.studentId", "firstname lastname username avatar")
      .populate("quizId", "title description difficulty map mode classId");

    if (!lobby) {
      // Return quiz info even if lobby doesn't exist
      const quiz = await Quiz.findById(quizId);
      if (!quiz) {
        return res.status(404).json({ message: "Quiz not found" });
      }
      return res.status(200).json({
        quiz: quiz,
        players: [],
        status: "waiting"
      });
    }

    // Filter out players with null studentId (in case of deleted students)
    const validPlayers = lobby.players.filter(p => p.studentId !== null);

    // Get classId from lobby or quiz
    const classId = lobby.classId || (lobby.quizId && lobby.quizId.classId);

    res.status(200).json({
      quiz: lobby.quizId,
      classId: classId, // Include classId in response
      players: validPlayers.map(p => ({
        id: p.studentId._id,
        _id: p.studentId._id,
        firstname: p.studentId.firstname,
        lastname: p.studentId.lastname,
        username: p.studentId.username,
        avatar: p.studentId.avatar,
        joinedAt: p.joinedAt
      })),
      status: lobby.status
    });
  } catch (error) {
    console.error("Error fetching lobby players:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Leave lobby (for students)
exports.leaveLobby = async (req, res) => {
  try {
    const { quizId } = req.params;
    const studentId = req.user.id;

    if (!quizId) {
      return res.status(400).json({ message: "Quiz ID is required" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(quizId)) {
      return res.status(400).json({ message: "Invalid quiz ID format" });
    }

    const lobby = await Lobby.findOne({ quizId });

    if (!lobby) {
      return res.status(404).json({ message: "Lobby not found" });
    }

    // Remove student from lobby
    lobby.players = lobby.players.filter(
      (p) => p.studentId.toString() !== studentId
    );

    // If no players left, delete the lobby
    if (lobby.players.length === 0) {
      await Lobby.findByIdAndDelete(lobby._id);
      
      // Emit WebSocket event
      try {
        const serverModule = require('../server');
        const io = serverModule.io;
        if (io) {
          io.to(`quiz-${quizId}`).emit('player-left-lobby', {
            quizId: quizId.toString(),
            studentId: studentId.toString(),
            playerCount: 0
          });
        }
      } catch (error) {
        console.error("Error emitting WebSocket event (player-left-lobby):", error);
        // Continue even if WebSocket fails
      }
      
      return res.status(200).json({ message: "Left lobby successfully" });
    }

    await lobby.save();
    
    // Emit WebSocket event to notify all clients
    try {
      const serverModule = require('../server');
      const io = serverModule.io;
      if (io) {
        io.to(`quiz-${quizId}`).emit('player-left-lobby', {
          quizId: quizId.toString(),
          studentId: studentId.toString(),
          playerCount: lobby.players.length
        });
      }
    } catch (error) {
      console.error("Error emitting WebSocket event (player-left-lobby):", error);
      // Continue even if WebSocket fails
    }
    
    res.status(200).json({ message: "Left lobby successfully" });
  } catch (error) {
    console.error("Error leaving lobby:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Teacher leaves lobby (deletes entire lobby)
exports.teacherLeaveLobby = async (req, res) => {
  try {
    const { quizId } = req.params;
    const teacherId = req.user.id;

    if (req.user.role !== "teacher") {
      return res.status(403).json({ message: "Only teachers can use this endpoint" });
    }

    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({ message: "Quiz not found" });
    }

    // Verify teacher owns this quiz
    if (quiz.createdBy.toString() !== teacherId) {
      return res.status(403).json({ message: "You don't have permission to close this lobby" });
    }

    // Delete the entire lobby
    const lobby = await Lobby.findOneAndDelete({ quizId });

    res.status(200).json({ 
      message: "Lobby closed successfully",
      classId: quiz.classId ? quiz.classId.toString() : null
    });
  } catch (error) {
    console.error("Error closing lobby:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Get quiz details for lobby (for teacher)
exports.getQuizLobby = async (req, res) => {
  try {
    const { quizId } = req.params;
    const teacherId = req.user.id;

    if (!quizId) {
      return res.status(400).json({ message: "Quiz ID is required" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(quizId)) {
      return res.status(400).json({ message: "Invalid quiz ID format" });
    }

    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({ message: "Quiz not found" });
    }

    // Verify teacher owns this quiz
    if (quiz.createdBy.toString() !== teacherId) {
      return res.status(403).json({ message: "You don't have permission to view this lobby" });
    }

    const lobby = await Lobby.findOne({ quizId })
      .populate("players.studentId", "firstname lastname username avatar");

    if (!lobby) {
      return res.status(200).json({
        quiz: quiz,
        players: [],
        status: "waiting"
      });
    }

    // Filter out players with null studentId (in case of deleted students)
    const validPlayers = lobby.players.filter(p => p.studentId !== null);

    res.status(200).json({
      quiz: quiz,
      players: validPlayers.map(p => ({
        id: p.studentId._id,
        _id: p.studentId._id,
        firstname: p.studentId.firstname,
        lastname: p.studentId.lastname,
        username: p.studentId.username,
        avatar: p.studentId.avatar,
        joinedAt: p.joinedAt
      })),
      status: lobby.status
    });
  } catch (error) {
    console.error("Error fetching quiz lobby:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Update lobby status when game starts (for teachers)
exports.updateLobbyStatus = async (req, res) => {
  try {
    const { quizId } = req.params;
    const { status } = req.body;
    const teacherId = req.user.id;

    if (!quizId) {
      return res.status(400).json({ message: "Quiz ID is required" });
    }

    if (!status) {
      return res.status(400).json({ message: "Status is required" });
    }

    // Validate status
    const validStatuses = ["waiting", "starting", "in_progress", "completed"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(quizId)) {
      return res.status(400).json({ message: "Invalid quiz ID format" });
    }

    // Find the quiz
    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({ message: "Quiz not found" });
    }

    // Verify teacher owns this quiz
    if (quiz.createdBy.toString() !== teacherId) {
      return res.status(403).json({ message: "You don't have permission to update this lobby status" });
    }

    // Find the lobby
    const lobby = await Lobby.findOne({ quizId });
    if (!lobby) {
      return res.status(404).json({ message: "Lobby not found" });
    }

    // Update lobby status
    lobby.status = status;
    if (status === "starting" || status === "in_progress") {
      lobby.startedAt = new Date();
    }
    await lobby.save();

    res.status(200).json({ 
      message: "Lobby status updated successfully",
      lobby: lobby
    });
  } catch (error) {
    console.error("Error updating lobby status:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};
