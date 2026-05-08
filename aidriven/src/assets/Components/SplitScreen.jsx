import { useEffect, useRef, useState } from "react";
import * as faceapi from "face-api.js";
import ChatInterface from "./Screen2/ChatInterface";

export default function SplitScreen({ domain, resumetext, onComplete }) {
  const videoRef = useRef(null);
  const [cameraError, setCameraError] = useState(false);
  const [messageCount, setMessageCount] = useState(0);
  const [interviewComplete, setInterviewComplete] = useState(false);
  const [faceWarning, setFaceWarning] = useState("");
  const [attentionScore, setAttentionScore] = useState(100);
  const [modelsLoaded, setModelsLoaded] = useState(false);

  const latestScoresRef = useRef(null);
  const detectionIntervalRef = useRef(null);

  // ─── Webcam ────────────────────────────────────────────────────────────────

  useEffect(() => {
    const startWebcam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (!stream || !stream.active || !stream.getVideoTracks().length) {
          throw new Error("Webcam not available");
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (error) {
        console.error("Error accessing webcam:", error);
        setCameraError(true);
      }
    };
    startWebcam();
  }, []);

  // ─── Face Detection ────────────────────────────────────────────────────────

  useEffect(() => {
    const loadModels = async () => {
      try {
        // Models must be placed in /public/models/
        await faceapi.nets.tinyFaceDetector.loadFromUri("/models");
        setModelsLoaded(true);

        detectionIntervalRef.current = setInterval(async () => {
          if (videoRef.current && videoRef.current.readyState === 4) {
            try {
              const detections = await faceapi.detectAllFaces(
                videoRef.current,
                new faceapi.TinyFaceDetectorOptions()
              );

              if (detections.length === 0) {
                setFaceWarning("⚠️ Face not detected — please stay in frame");
                setAttentionScore((prev) => Math.max(0, prev - 2));
              } else if (detections.length > 1) {
                setFaceWarning("⚠️ Multiple faces detected");
                setAttentionScore((prev) => Math.max(0, prev - 1));
              } else {
                setFaceWarning("");
                // Slowly recover attention score when face is present
                setAttentionScore((prev) => Math.min(100, prev + 1));
              }
            } catch (err) {
              // silent — detection can fail on individual frames
            }
          }
        }, 3000);
      } catch (err) {
        console.warn("Face detection models could not be loaded:", err.message);
        // App works fine without face detection
      }
    };

    loadModels();
    return () => clearInterval(detectionIntervalRef.current);
  }, []);

  // ─── Cleanup webcam on unmount ─────────────────────────────────────────────

  useEffect(() => {
    return () => {
      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // ─── Handlers ──────────────────────────────────────────────────────────────

  const handleMessageCountUpdate = (count, scores) => {
    setMessageCount(count);
    if (scores) {
      latestScoresRef.current = scores;
    }
    if (count >= 3 && !interviewComplete) {
      setInterviewComplete(true);
    }
  };

  const handleCompleteInterview = () => {
    // Stop webcam
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach((t) => t.stop());
    }
    // Stop face detection
    clearInterval(detectionIntervalRef.current);

    // Pass real AI scores (plus attention score) to parent
    const finalScores = latestScoresRef.current
      ? {
          ...latestScoresRef.current,
          // Blend attentionScore into softSkills (weighted 20%)
          softSkills: Math.round(
            latestScoresRef.current.softSkills * 0.8 + attentionScore * 0.2
          ),
        }
      : null;

    if (onComplete) {
      onComplete(finalScores);
    }
  };

  // ─── Attention color helper ────────────────────────────────────────────────

  const getAttentionColor = () => {
    if (attentionScore >= 80) return "text-green-400";
    if (attentionScore >= 50) return "text-yellow-400";
    return "text-red-400";
  };

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-screen bg-[#171717] overflow-hidden">
      <div className="flex flex-grow overflow-hidden">
        {/* Left — Webcam */}
        <div className="w-1/2 bg-black flex items-center justify-center relative">
          {cameraError ? (
            <p className="text-white text-xl">
              Error accessing camera. Please check your webcam settings.
            </p>
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover transform scale-x-[-1]"
            />
          )}

          {/* Interview status */}
          <div className="absolute top-4 left-4 bg-[#1e1e1e] px-3 py-1 rounded-md border border-gray-700">
            <p className="text-white flex items-center">
              <span
                className={`inline-block w-3 h-3 rounded-full mr-2 ${
                  messageCount > 0 ? "bg-green-500" : "bg-gray-500"
                }`}
              ></span>
              Interview {messageCount > 0 ? "Active" : "Ready"}
            </p>
          </div>

          {/* Attention score (only show if models loaded) */}
          {modelsLoaded && (
            <div className="absolute top-4 right-4 bg-[#1e1e1e] px-3 py-1 rounded-md border border-gray-700">
              <p className={`text-sm font-mono font-bold ${getAttentionColor()}`}>
                Attention: {attentionScore}%
              </p>
            </div>
          )}

          {/* Face warning */}
          {faceWarning && (
            <div className="absolute bottom-4 left-0 right-0 mx-4 bg-red-900/80 border border-red-500 text-white text-sm p-2 rounded text-center">
              {faceWarning}
            </div>
          )}
        </div>

        {/* Right — Chat */}
        <div className="w-1/2 overflow-hidden">
          <ChatInterface
            domain={domain}
            resumeText={resumetext}
            onMessageCountUpdate={handleMessageCountUpdate}
          />
        </div>
      </div>

      {/* Complete button */}
      <div className="p-4 bg-[#1e1e1e] border-t border-gray-700 flex justify-center">
        <button
          onClick={handleCompleteInterview}
          disabled={!interviewComplete}
          className={`px-6 py-3 rounded-lg font-bold text-white ${
            interviewComplete
              ? "bg-green-600 hover:bg-green-700"
              : "bg-gray-600 cursor-not-allowed opacity-50"
          } transition duration-300`}
        >
          {interviewComplete
            ? "Complete Interview"
            : "Answer More Questions to Complete"}
        </button>
      </div>
    </div>
  );
}