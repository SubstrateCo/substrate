//! The people in the video. EDIT THIS FILE to put in real team members.
//!
//! - `name` / `role`: shown in every app (Slack, Substrate, ...).
//! - `avatar`: a square image file in `media/` (for example `"jim.jpg"`). `None` draws a
//!   circle with the person's initials on `color`.
//! - Wireframes read people only from here, so one edit changes every scene.

#[derive(Debug, Clone, Copy)]
pub struct Person {
    pub name: &'static str,
    pub role: &'static str,
    pub avatar: Option<&'static str>,
    pub color: &'static str,
}

impl Person {
    /// First name, for short labels and mentions.
    pub fn first(&self) -> &'static str {
        self.name.split(' ').next().unwrap_or(self.name)
    }

    /// Up to two initials for the placeholder avatar.
    pub fn initials(&self) -> String {
        self.name
            .split(' ')
            .filter_map(|part| part.chars().next())
            .take(2)
            .collect::<String>()
            .to_uppercase()
    }
}

/// The person whose point of view the video shows. They do all the work.
pub const YOU: Person = Person { name: "Maharshi Patel", role: "Engineering", avatar: None, color: "#5b7fd6" };
/// Asks for the status of an engineering task.
pub const ENGINEER: Person = Person { name: "Adit Patel", role: "Engineering", avatar: None, color: "#c2674a" };
/// Asks for help after a customer signs.
pub const SALES: Person = Person { name: "Jim Halpert", role: "Sales", avatar: Some("jim.jpg"), color: "#3f9c84" };
/// Asks when we last talked to a client.
pub const SUCCESS: Person = Person { name: "Dwight Schrute", role: "Customer success", avatar: Some("dwight.jpg"), color: "#a45bb5" };
/// The accountant who asks what this costs.
pub const ACCOUNTANT: Person = Person { name: "Oscar Martinez", role: "Accounting", avatar: Some("oscar.jpg"), color: "#c99a3a" };
/// Extra requester for the pile-up.
pub const DESIGNER: Person = Person { name: "Pam Beesly", role: "Design", avatar: Some("pam.jpg"), color: "#d0608f" };
/// Extra requester for the pile-up.
pub const FOUNDER: Person = Person { name: "Michael Scott", role: "Regional Manager", avatar: Some("michael.jpg"), color: "#6c8a3c" };

/// Everyone, in sidebar order.
pub const EVERYONE: [Person; 7] = [YOU, ENGINEER, SALES, SUCCESS, ACCOUNTANT, DESIGNER, FOUNDER];

/// The team's workspace name (Slack workspace, Substrate organization).
pub const COMPANY: &str = "Lumen";
/// The agent's display name in Substrate.
pub const AGENT_NAME: &str = "Substrate";

/// An agent someone on the team has made. `color` tints its avatar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Agent {
    pub name: &'static str,
    pub color: &'static str,
}

/// The default agent, where a page shows only one.
pub const AGENT: Agent = Agent { name: AGENT_NAME, color: "#3d4b5e" };
/// The agents the team asks in the video. EDIT THESE to rename or recolor them.
pub const AGENT_ENG: Agent = Agent { name: "Eng", color: "#3a5bb0" };
pub const AGENT_SALES: Agent = Agent { name: "Sales", color: "#2c7d66" };
pub const AGENT_OPS: Agent = Agent { name: "Ops", color: "#96622a" };
pub const AGENTS: [Agent; 3] = [AGENT_ENG, AGENT_SALES, AGENT_OPS];

/// The agent called `name`, if there is one.
pub fn agent_named(name: &str) -> Option<Agent> {
    AGENTS.into_iter().find(|agent| agent.name == name)
}

/// Client companies named in the requests. Invented; replace as needed.
pub const CLIENT_SIGNED: &str = "Halcyon Labs";
pub const CLIENT_TALK: &str = "Northwind Freight";
