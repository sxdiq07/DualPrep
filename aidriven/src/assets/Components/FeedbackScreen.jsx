import React from 'react';

function FeedbackScreen({ scores, domain, onFinish }) {
  const defaultScores = {
    technicalSkills: 50,
    softSkills: 50,
    problemSolving: 50,
    technicalQuote: null,
    softSkillsQuote: null,
    problemSolvingQuote: null,
  };

  const finalScores = scores || defaultScores;

  const totalScore = Math.round(
    (finalScores.technicalSkills + finalScores.softSkills + finalScores.problemSolving) / 3
  );

  const getScoreColor = (score) => {
    if (score >= 80) return "text-green-500";
    if (score >= 60) return "text-yellow-500";
    return "text-red-500";
  };

  const getBarColor = (score) => {
    if (score >= 80) return "bg-green-500";
    if (score >= 60) return "bg-yellow-500";
    return "bg-red-500";
  };

  const getFeedback = (score) => {
    const feedbackRanges = [
      { min: 80, label: "Excellent" },
      { min: 70, label: "Good" },
      { min: 60, label: "Satisfactory" },
      { min: 50, label: "Needs Improvement" },
      { min: 0, label: "Insufficient" },
    ];
    return feedbackRanges.find((range) => score >= range.min).label;
  };

  const getDetailedFeedback = (skillType, score) => {
    const feedbackMap = {
      technicalSkills: {
        excellent: `Your technical skills in ${domain} are excellent. You demonstrated comprehensive understanding and advanced proficiency.`,
        good: `Your technical skills in ${domain} are strong. You showed solid understanding of key concepts.`,
        satisfactory: `Your technical skills in ${domain} meet the basic requirements. Some areas could benefit from deeper understanding.`,
        needsImprovement: `Several areas in ${domain} technical knowledge need improvement. Focus on core concepts.`,
        insufficient: `Your technical knowledge in ${domain} doesn't meet the minimum requirements. We recommend studying the fundamentals.`,
      },
      softSkills: {
        excellent: "Your communication was exceptional — clear articulation and professional demeanor throughout.",
        good: "Your communication was clear and professional. You articulated thoughts well.",
        satisfactory: "Your communication skills are adequate, though more clarity would help in some areas.",
        needsImprovement: "Work on communication clarity and professional articulation of ideas.",
        insufficient: "Your communication skills need significant improvement to meet professional standards.",
      },
      problemSolving: {
        excellent: "You demonstrated excellent problem-solving with innovative approaches and efficient solutions.",
        good: "You demonstrated good problem-solving, approaching challenges methodically.",
        satisfactory: "Your problem-solving approach is functional but could benefit from more structure.",
        needsImprovement: "Work on a more analytical approach when facing technical challenges.",
        insufficient: "Your problem-solving skills need significant development for this role.",
      },
    };

    let level;
    if (score >= 80) level = "excellent";
    else if (score >= 70) level = "good";
    else if (score >= 60) level = "satisfactory";
    else if (score >= 50) level = "needsImprovement";
    else level = "insufficient";

    return feedbackMap[skillType][level];
  };

  const ProgressBar = ({ percentage, label, barColor, quoteText, quoteColor, quoteBorder }) => (
    <div className="mb-8">
      <div className="flex justify-between items-center mb-2">
        <span className="text-lg font-semibold text-gray-200">{label}</span>
        <span className={`text-xl font-bold ${getScoreColor(percentage)}`}>
          {percentage}%
        </span>
      </div>
      <div className="w-full bg-gray-700 rounded-full h-4">
        <div
          className={`h-4 rounded-full transition-all duration-1000 ${barColor}`}
          style={{ width: `${percentage}%` }}
        />
      </div>
      <div className="mt-1 text-right text-gray-400 text-sm">
        {getFeedback(percentage)}
      </div>
      {quoteText && (
        <p className={`mt-2 italic text-sm border-l-2 pl-3 ${quoteColor} ${quoteBorder}`}>
          You said: "{quoteText}"
        </p>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#171717] text-white flex flex-col">
      {/* Header */}
      <header className="bg-[#1e1e1e] p-6 border-b border-gray-700">
        <h1 className="text-3xl font-bold text-center">Interview Feedback</h1>
        <p className="text-gray-400 text-center mt-2">{domain} Position Assessment</p>
      </header>

      {/* Content */}
      <div className="flex-grow p-8 max-w-4xl mx-auto w-full">
        {/* Overall score */}
        <div className="bg-[#1e1e1e] rounded-lg p-6 mb-8 text-center border border-gray-700">
          <h2 className="text-2xl font-semibold mb-2">Overall Performance</h2>
          <div className={`text-6xl font-bold mb-3 ${getScoreColor(totalScore)}`}>
            {totalScore}%
          </div>
          <p className="text-xl text-gray-300">{getFeedback(totalScore)}</p>
        </div>

        {/* Individual scores */}
        <div className="bg-[#1e1e1e] rounded-lg p-6 border border-gray-700">
          <h2 className="text-2xl font-semibold mb-6">Detailed Assessment</h2>

          <ProgressBar
            percentage={finalScores.technicalSkills}
            label="Technical Skills"
            barColor="bg-blue-500"
            quoteText={finalScores.technicalQuote}
            quoteColor="text-blue-400"
            quoteBorder="border-blue-500"
          />

          <ProgressBar
            percentage={finalScores.softSkills}
            label="Communication Skills"
            barColor="bg-purple-500"
            quoteText={finalScores.softSkillsQuote}
            quoteColor="text-purple-400"
            quoteBorder="border-purple-500"
          />

          <ProgressBar
            percentage={finalScores.problemSolving}
            label="Problem Solving"
            barColor="bg-green-500"
            quoteText={finalScores.problemSolvingQuote}
            quoteColor="text-green-400"
            quoteBorder="border-green-500"
          />

          {/* Feedback summary */}
          <div className="mt-8 p-4 bg-[#252525] rounded border border-gray-700">
            <h3 className="text-xl font-semibold mb-4">Feedback Summary</h3>

            <div className="mb-4">
              <p className="text-gray-300">
                {getDetailedFeedback("technicalSkills", finalScores.technicalSkills)}
              </p>
            </div>

            <div className="mb-4">
              <p className="text-gray-300">
                {getDetailedFeedback("softSkills", finalScores.softSkills)}
              </p>
            </div>

            <div>
              <p className="text-gray-300">
                {getDetailedFeedback("problemSolving", finalScores.problemSolving)}
              </p>
            </div>
          </div>
        </div>

        {/* Action */}
        <div className="mt-8 flex justify-center">
          <button
            onClick={onFinish}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-lg transition duration-300"
          >
            Finish & Return to Home
          </button>
        </div>
      </div>
    </div>
  );
}

export default FeedbackScreen;