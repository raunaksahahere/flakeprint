import { ACTION_INPUTS } from '@/features/inputs/actionInputs';

export const metadata = { title: 'Action Inputs · Flakeprint' };

/** Every input of the Flakeprint action, with its default (generated from action.yml). */
export default function ActionInputsPage() {
  return (
    <main id="main" className="center-canvas">
      <div className="greeting-row">
        <div>
          <h1 className="greeting-title">Action Inputs</h1>
          <div className="greeting-sub">
            Inputs of <code>raunaksahahere/flakeprint@v0</code>. Only <code>results</code> and <code>test-outcome</code> are usually needed.
          </div>
        </div>
      </div>
      <section className="panel-white">
        <h2 className="block-title">Action Inputs ({ACTION_INPUTS.length})</h2>
        <div className="table-scroll">
          <table className="ev-table">
            <thead>
              <tr>
                <th>Input</th>
                <th>Default</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {ACTION_INPUTS.map((inp) => (
                <tr key={inp.name}>
                  <td>
                    <code>{inp.name}</code>
                  </td>
                  <td>{inp.defaultVal ? <code style={{ whiteSpace: 'pre-wrap' }}>{inp.defaultVal}</code> : '—'}</td>
                  <td>{inp.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
