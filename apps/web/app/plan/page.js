import Planner from '../../components/Planner';
import '../planner/planner.css';
import './requirements.css';
import './venue.css';
import './graph.css';

export const metadata = { title: 'Your seating needs | Baithak' };

export default function PlanPage() {
  return <Planner initial="Assistant" />;
}
