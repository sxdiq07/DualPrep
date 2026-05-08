import React, { useState, useRef, useEffect } from "react";
import {
  generateInterviewQuestion,
  generateFollowUpQuestion,
  generateTechnicalQuestion,
  generateScores,
} from "../../../services/cohereService";

function ChatInterface({ domain, resumeText, onMessageCountUpdate }) {
  const [messages, setMessages] = useState([]);
  const [userInput, setUserInput] = useState("");
  const [isTyping, setIsTyping] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [questionCount, setQuestionCount] = useState(0);
  const [timeLeft, setTimeLeft] = useState(120); // 2 minutes per question

  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const recognitionRef = useRef(null);
  const shouldRestartRef = useRef(false);
  const scoresRef = useRef(null);
  const timerRef = useRef(null);

  // ─── Timer ────────────────────────────────────────────────────────────────

  const resetTimer = () => {
    clearInterval(timerRef.current);
    setTimeLeft(120);
    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  // ─── Scroll ────────────────────────────────────────────────────────────────

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  // ─── Effects ───────────────────────────────────────────────────────────────

  useEffect(() => {
    scrollToBottom();
    if (onMessageCountUpdate) {
      onMessageCountUpdate(messages.length, scoresRef.current);
    }
  }, [messages, onMessageCountUpdate]);

  useEffect(() => {
    getFirstQuestion();
  }, []);

  useEffect(() => {
    setupSpeechRecognition();
    return () => {
      if (recognitionRef.current) recognitionRef.current.stop();
      clearInterval(timerRef.current);
    };
  }, []);

  // ─── Speech Recognition ────────────────────────────────────────────────────

  const setupSpeechRecognition = () => {
    if ("SpeechRecognition" in window || "webkitSpeechRecognition" in window) {
      const SpeechRecognition =
        window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = "en-US";

      recognitionRef.current.onresult = (event) => {
        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += t;
          } else {
            interimTranscript += t;
          }
        }

        if (finalTranscript !== "") {
          setUserInput((prev) => prev + finalTranscript + " ");
        }
        setTranscript(interimTranscript);
      };

      recognitionRef.current.onerror = (event) => {
        console.error("Speech recognition error:", event.error);
        switch (event.error) {
          case "network":
            setTimeout(() => {
              if (shouldRestartRef.current) {
                try {
                  recognitionRef.current.stop();
                  setTimeout(() => recognitionRef.current.start(), 1000);
                } catch (e) {
                  console.error("Error restarting speech recognition:", e);
                }
              }
            }, 1000);
            break;
          case "not-allowed":
          case "permission-denied":
            console.error("Microphone permission denied");
            shouldRestartRef.current = false;
            setIsListening(false);
            break;
          case "no-speech":
            console.log("No speech detected");
            break;
          case "audio-capture":
            console.error("No microphone device available");
            shouldRestartRef.current = false;
            setIsListening(false);
            break;
          default:
            setIsListening(false);
        }
      };

      // Fixed: use shouldRestartRef instead of non-existent .error property
      recognitionRef.current.onend = () => {
        if (shouldRestartRef.current) {
          try {
            recognitionRef.current.start();
          } catch (e) {
            console.error("Error restarting speech recognition:", e);
            shouldRestartRef.current = false;
            setIsListening(false);
          }
        }
      };
    } else {
      console.warn("Speech recognition not supported in this browser.");
    }
  };

  const startListening = () => {
    if (recognitionRef.current && !isListening && !isSpeaking) {
      shouldRestartRef.current = true;
      setIsListening(true);
      recognitionRef.current.start();
    }
  };

  const stopListening = () => {
    if (recognitionRef.current && isListening) {
      shouldRestartRef.current = false;
      setIsListening(false);
      recognitionRef.current.stop();
      if (transcript) {
        setUserInput((prev) => prev + transcript);
        setTranscript("");
      }
    }
  };

  // ─── Speech Synthesis ──────────────────────────────────────────────────────

  const speakMessage = (text) => {
    window.speechSynthesis.cancel();
    setIsSpeaking(true);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.9;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    utterance.onend = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  // ─── Interview Logic ───────────────────────────────────────────────────────

  const getFirstQuestion = async () => {
    try {
      setIsTyping(true);
      setMessages([]);
      const aiMessage = await generateInterviewQuestion(domain, resumeText);
      await new Promise((resolve) => setTimeout(resolve, 500));
      setMessages([{ sender: "ai", text: aiMessage }]);
      setQuestionCount(1);
      speakMessage(aiMessage);
      resetTimer();
      setIsTyping(false);
    } catch (error) {
      console.error("Error fetching initial question:", error);
      const fallback = `Hi! I'm excited to learn more about your experience in ${domain}. I'd love to hear what inspired you to pursue this field - could you share your story with me?`;
      setMessages([{ sender: "ai", text: fallback }]);
      setQuestionCount(1);
      speakMessage(fallback);
      resetTimer();
      setIsTyping(false);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (userInput.trim() === "") return;

    const currentInput = userInput;
    setUserInput("");
    setTranscript("");

    const updatedMessages = [...messages, { sender: "user", text: currentInput }];
    setMessages(updatedMessages);

    const conversationHistory = updatedMessages
      .map((msg) => `${msg.sender === "ai" ? "Interviewer" : "Candidate"}: ${msg.text}`)
      .join("\n");

    setIsTyping(true);
    let aiMessage;
    try {
      if (questionCount <= 2) {
        aiMessage = await generateFollowUpQuestion(domain, resumeText, conversationHistory);
      } else {
        aiMessage = await generateTechnicalQuestion(domain, resumeText, conversationHistory);
      }
      setQuestionCount((prev) => prev + 1);
    } catch (error) {
      console.error("Error generating AI response:", error);
      aiMessage = "That's interesting. Can you elaborate more on that?";
    }

    const finalMessages = [...updatedMessages, { sender: "ai", text: aiMessage }];
    setMessages(finalMessages);
    setIsTyping(false);
    speakMessage(aiMessage);
    resetTimer();

    // Generate AI scores after 8 messages (4 exchanges)
    if (finalMessages.length >= 8 && !scoresRef.current) {
      const fullHistory = finalMessages
        .map((m) => `${m.sender === "ai" ? "Interviewer" : "Candidate"}: ${m.text}`)
        .join("\n");
      try {
        const scores = await generateScores(fullHistory, domain);
        scoresRef.current = scores;
      } catch (err) {
        console.error("Score generation failed:", err);
      }
    }
  };

  // ─── Render ────────────────────────────────────────────────────────────────

  const formatTime = (secs) =>
    `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  return (
    <div className="flex flex-col h-full bg-[#171717] text-white overflow-hidden">
      {/* Header */}
      <div className="bg-[#1e1e1e] p-3 border-b border-gray-700 flex justify-between items-center">
        <h2 className="font-bold text-lg">{domain} Interview</h2>
        <div className="flex items-center gap-4">
          <div className="flex items-center">
            <span
              className={`inline-block w-3 h-3 rounded-full mr-2 ${
                isListening ? "bg-green-500 animate-pulse" : "bg-gray-500"
              }`}
            ></span>
            <span className="text-sm text-gray-400">
              {isListening ? "Listening..." : isSpeaking ? "AI Speaking..." : "Ready"}
            </span>
          </div>
          <div className="text-sm text-gray-400">Questions: {questionCount}</div>
          {/* Timer */}
          <div
            className={`text-sm font-mono font-bold px-2 py-1 rounded ${
              timeLeft <= 30
                ? "text-red-400 bg-red-900/30 animate-pulse"
                : "text-gray-400"
            }`}
          >
            ⏱ {formatTime(timeLeft)}
          </div>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={messagesContainerRef}
        className="flex-grow overflow-y-auto p-4 bg-[#1e1e1e]"
        style={{ maxHeight: "calc(100% - 130px)" }}
      >
        <div className="space-y-4">
          {messages.map((msg, index) => (
            <div
              key={index}
              className={`${
                msg.sender === "ai" ? "bg-[#2a2a2a]" : "bg-[#333333]"
              } p-4 rounded-lg mb-4`}
            >
              <div className="flex items-center mb-2">
                <div
                  className={`w-8 h-8 rounded-full ${
                    msg.sender === "ai" ? "bg-blue-600" : "bg-green-600"
                  } flex items-center justify-center mr-2`}
                >
                  <span className="text-sm font-bold">
                    {msg.sender === "ai" ? "AI" : "You"}
                  </span>
                </div>
                <span className="font-medium">
                  {msg.sender === "ai" ? "AI Interviewer" : "You"}
                </span>
              </div>
              <p className="text-gray-200">{msg.text}</p>
            </div>
          ))}

          {isTyping && (
            <div className="bg-[#2a2a2a] p-4 rounded-lg">
              <div className="flex items-center mb-2">
                <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center mr-2">
                  <span className="text-sm font-bold">AI</span>
                </div>
                <span className="font-medium">AI Interviewer</span>
              </div>
              <p className="text-gray-400">Thinking...</p>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input */}
      <div className="p-4 bg-[#1e1e1e] border-t border-gray-700">
        <form onSubmit={handleSendMessage}>
          <div className="mb-2">
            {transcript && (
              <div className="text-gray-400 text-sm italic mb-2">
                Hearing: {transcript}
              </div>
            )}
            <div className="flex space-x-2">
              <button
                type="button"
                onClick={startListening}
                disabled={isListening || isSpeaking}
                className={`px-4 py-2 rounded transition duration-300 focus:outline-none ${
                  isListening
                    ? "bg-green-700"
                    : "bg-green-600 hover:bg-green-700"
                } text-white disabled:opacity-50`}
              >
                {isListening ? "Speaking..." : "Start Speaking"}
              </button>
              <button
                type="button"
                onClick={stopListening}
                disabled={!isListening || isSpeaking}
                className="bg-red-600 text-white px-4 py-2 rounded hover:bg-red-700 transition duration-300 focus:outline-none disabled:opacity-50"
              >
                Stop Speaking
              </button>
            </div>
          </div>
          <div className="flex">
            <input
              type="text"
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              className="flex-grow p-3 border border-gray-700 bg-[#2a2a2a] text-white focus:outline-none focus:ring-2 focus:ring-blue-500 rounded-l"
              placeholder="Type your response or use speech buttons..."
            />
            <button
              type="submit"
              disabled={isSpeaking}
              className="bg-blue-600 text-white px-6 py-3 rounded-r hover:bg-blue-700 transition duration-300 focus:outline-none disabled:opacity-50"
            >
              Send
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default ChatInterface;