# Aavi Watch

Aavi Watch is the Kiro Crew App behind Aavi, which tells US families what their city's public record says about the lead water pipe at their address.

Once a day it asks each covered city's public server how many water lines it lists as lead, galvanized requiring replacement, unknown and non-lead, and saves a dated line. Over weeks those lines show whether a city's unknowns are going down.

The daily job is a plain command run by Crew's scheduler. It makes no model call and spends no credits.

Later versions add a check for changes in a city's data fields, and an agent that adds a new city from a short spec and opens a pull request.

It never stores, prints or logs a home address. It stores counts only.
