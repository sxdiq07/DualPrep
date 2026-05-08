import { useState } from 'react'
import './App.css'
import DomainAndResume from './assets/Components/DomainAndResume'
import SplitScreen from './assets/Components/SplitScreen'
import FeedbackScreen from './assets/Components/FeedbackScreen'
import { resetTopics } from './services/cohereService'

function App() {
  const [screen, setScreen] = useState('domainResume');
  const [domainData, setDomainData] = useState({
    domain: '',
    resumeText: ''
  });
  const [scores, setScores] = useState(null);

  const handleDomainResumeNext = (domain, resumeText) => {
    resetTopics(); // clear topics from any previous session
    setDomainData({ domain, resumeText });
    setScreen('interview');
  };

  const handleInterviewComplete = (interviewScores) => {
    // Use real AI-generated scores from ChatInterface
    // Fall back to neutral 50s only if scoring completely failed
    setScores(interviewScores || {
      technicalSkills: 50,
      softSkills: 50,
      problemSolving: 50,
      technicalQuote: null,
      softSkillsQuote: null,
      problemSolvingQuote: null,
    });
    setScreen('feedback');
  };

  const handleFinish = () => {
    setDomainData({ domain: '', resumeText: '' });
    setScores(null);
    setScreen('domainResume');
  };

  return (
    <>
      {screen === 'domainResume' && (
        <DomainAndResume onNext={handleDomainResumeNext} />
      )}
      {screen === 'interview' && (
        <SplitScreen
          domain={domainData.domain}
          resumetext={domainData.resumeText}
          onComplete={handleInterviewComplete}
        />
      )}
      {screen === 'feedback' && (
        <FeedbackScreen
          scores={scores}
          domain={domainData.domain}
          onFinish={handleFinish}
        />
      )}
    </>
  )
}

export default App